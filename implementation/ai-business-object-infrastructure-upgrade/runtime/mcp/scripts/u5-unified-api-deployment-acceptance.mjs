import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const apiBase = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const readKeyService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const expectedTools = [
  'get_business_object_exact',
  'get_business_object_manifest',
  'get_central_platform_overview',
  'get_central_project_detail',
  'get_central_reference_and_rules',
  'get_central_section_detail',
  'get_central_work_item_detail',
  'get_cockpit_overview',
  'get_domain_and_workflow_status',
  'get_frontend_page_contract',
  'get_project_detail',
  'list_central_platform_objects',
  'list_frontend_pages',
  'list_project_os_objects',
  'query_business_objects',
].sort();

const readKey = execFileSync('security', [
  'find-generic-password', '-s', readKeyService, '-a', 'unified_api_read_key', '-w',
], { encoding: 'utf8' }).trim();

function form(values) {
  return new URLSearchParams(values).toString();
}

function directRaw(path, query = {}) {
  const url = new URL(path, apiBase);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }
  const output = execFileSync('curl', [
    '--silent', '--show-error', '--max-time', '35', '--proxy', 'http://127.0.0.1:6789',
    '--header', 'Accept: application/json', '--header', `Authorization: Bearer ${readKey}`,
    '--write-out', '\n%{http_code}', url.toString(),
  ], { encoding: 'utf8', maxBuffer: 5_000_000 });
  const split = output.lastIndexOf('\n');
  const payload = JSON.parse(output.slice(0, split));
  const status = Number(output.slice(split + 1));
  return { status, payload };
}

function direct(path, query = {}) {
  const result = directRaw(path, query);
  assert.equal(result.status, 200, `direct ${path} status ${result.status}`);
  return result.payload;
}

function stableEnvelope(value) {
  return {
    api_version: value.api_version,
    service_version: value.service_version,
    registry_version: value.registry_version,
    data: value.data,
  };
}

function toolJson(result) {
  assert.notEqual(result.isError, true, result.content?.[0]?.text ?? 'tool error');
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

function stableError(value) {
  return {
    ...value,
    error: value?.error ? { ...value.error, request_id: '<redacted-request-id>' } : value?.error,
  };
}

async function callAndCompare(client, name, args, path, query = {}) {
  const mcp = toolJson(await client.callTool({ name, arguments: args }));
  const api = direct(path, query);
  assert.deepEqual(stableEnvelope(mcp), stableEnvelope(api), `${name} differs from unified API`);
  assert.equal(mcp.service_version, '0.5.0');
  return mcp;
}

async function callAndCompareError(client, name, args, path, query = {}) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, true);
  const mcp = result.structuredContent ?? JSON.parse(result.content[0].text);
  const api = directRaw(path, query);
  assert.ok(api.status >= 400);
  assert.deepEqual(stableError(mcp), stableError(api.payload), `${name} error differs from unified API`);
  return { status: api.status, code: api.payload?.error?.code };
}

const healthResponse = await fetch(`${endpoint}/healthz`);
assert.equal(healthResponse.status, 200);
const health = await healthResponse.json();
assert.deepEqual(health, {
  status: 'ok',
  service: 'middle-platform-unified-api-readonly-mcp',
  version: '0.4.0',
  mode: 'api_thin_adapter',
});

const rootResponse = await fetch(`${endpoint}/`);
assert.equal(rootResponse.status, 200);
const root = await rootResponse.json();
assert.equal(root.version, '0.4.0');
assert.deepEqual(root.write_operations, []);

const metadataResponse = await fetch(`${endpoint}/.well-known/oauth-authorization-server`);
assert.equal(metadataResponse.status, 200);
const metadata = await metadataResponse.json();
const registrationResponse = await fetch(metadata.registration_endpoint, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    redirect_uris: [callback],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    client_name: '[U5_SYNTH][AUTO_CLEAN] MCP 0.4.0 deployment acceptance',
  }),
});
assert.equal(registrationResponse.status, 201);
const registration = await registrationResponse.json();

const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const state = randomBytes(12).toString('base64url');
const authorizeUrl = new URL(metadata.authorization_endpoint);
for (const [key, value] of Object.entries({
  response_type: 'code',
  client_id: registration.client_id,
  redirect_uri: callback,
  scope: 'mcp:read offline_access',
  state,
  code_challenge: challenge,
  code_challenge_method: 'S256',
  resource: `${endpoint}/mcp`,
})) authorizeUrl.searchParams.set(key, value);
const authorization = await fetch(authorizeUrl, { redirect: 'manual' });
assert.equal(authorization.status, 302);
const callbackUrl = new URL(authorization.headers.get('location'));
assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
assert.equal(callbackUrl.searchParams.get('state'), state);
const tokenResponse = await fetch(metadata.token_endpoint, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: form({
    grant_type: 'authorization_code',
    code: callbackUrl.searchParams.get('code'),
    client_id: registration.client_id,
    redirect_uri: callback,
    code_verifier: verifier,
    resource: `${endpoint}/mcp`,
  }),
});
assert.equal(tokenResponse.status, 200);
const tokens = await tokenResponse.json();
assert.ok(tokens.access_token);
assert.ok(tokens.refresh_token);

let client;
let summary;
try {
  const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  });
  client = new Client({ name: 'u5-unified-api-deployment-acceptance', version: '1.0.0' });
  await client.connect(transport);
  const tools = await client.listTools();
  const toolNames = tools.tools.map((tool) => tool.name).sort();
  assert.deepEqual(toolNames, expectedTools);
  assert.equal(tools.tools.every((tool) => tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint === false), true);

  const manifest = await callAndCompare(client, 'get_business_object_manifest', {}, '/v2/data/manifest');
  assert.equal(Object.keys(manifest.data.objects).length, 27);

  const projects = await callAndCompare(
    client,
    'query_business_objects',
    { objectType: 'central_projects', sort: '-updatedAt', page: 1, pageSize: 1 },
    '/v2/data/objects',
    { object_type: 'central_projects', sort: '-updatedAt', page: 1, page_size: 1 },
  );
  assert.ok(projects.data.items[0]);
  const projectRecord = projects.data.items[0];
  await callAndCompare(
    client,
    'get_business_object_exact',
    { objectType: 'central_projects', recordId: projectRecord.id },
    `/v2/data/objects/central_projects/${projectRecord.id}`,
  );

  const cockpit = await callAndCompare(
    client,
    'get_cockpit_overview',
    { recentLimit: 2 },
    '/v2/data/cockpit-overview',
    { recent_limit: 2 },
  );
  const emptyProjectDetail = await callAndCompareError(
    client,
    'get_project_detail',
    { project: '__u5_missing_project__', includeSoftwareEngineering: true },
    '/v2/data/projects/__u5_missing_project__/detail',
    { include_software_engineering: true },
  );
  await callAndCompare(
    client,
    'list_project_os_objects',
    { objectType: 'tasks', sort: '-updatedAt', page: 1, pageSize: 1 },
    '/v2/data/objects',
    { object_type: 'tasks', sort: '-updatedAt', page: 1, page_size: 1 },
  );
  await callAndCompare(
    client,
    'get_domain_and_workflow_status',
    { domain: 'core', includeWorkflowHealth: true },
    '/v2/data/domains/core/workflow-status',
    { include_workflow_health: true },
  );

  const central = await callAndCompare(client, 'get_central_platform_overview', {}, '/v2/data/central/overview');
  const sectionName = central.data.sections[0]?.name;
  const centralProjectName = central.data.projects[0]?.name;
  assert.ok(sectionName);
  assert.ok(centralProjectName);
  await callAndCompare(
    client,
    'get_central_section_detail',
    { section: sectionName },
    `/v2/data/central/sections/${encodeURIComponent(sectionName)}`,
  );
  const centralProject = await callAndCompare(
    client,
    'get_central_project_detail',
    { project: centralProjectName },
    `/v2/data/central/projects/${encodeURIComponent(centralProjectName)}`,
  );
  const workItemName = centralProject.data.work_items[0]?.name;
  assert.ok(workItemName);
  await callAndCompare(
    client,
    'get_central_work_item_detail',
    { workItem: workItemName },
    `/v2/data/central/work-items/${encodeURIComponent(workItemName)}`,
  );
  await callAndCompare(
    client,
    'list_central_platform_objects',
    { objectType: 'central_work_items', sort: '-updatedAt', page: 1, pageSize: 1 },
    '/v2/data/objects',
    { object_type: 'central_work_items', sort: '-updatedAt', page: 1, page_size: 1 },
  );
  await callAndCompare(
    client,
    'get_central_reference_and_rules',
    { section: sectionName, reviewState: 'all' },
    '/v2/data/central/reference-rules',
    { section: sectionName, review_state: 'all' },
  );
  const pages = await callAndCompare(client, 'list_frontend_pages', {}, '/v2/ui/pages');
  const pageKey = pages.data.pages[0]?.page_key;
  assert.ok(pageKey);
  const page = await callAndCompare(
    client,
    'get_frontend_page_contract',
    { pageKey },
    `/v2/ui/pages/${encodeURIComponent(pageKey)}`,
  );
  assert.equal(page.data.blocks.length, 14);
  assert.equal(page.data.completeness.partial, false);

  const unknownWrite = await client.callTool({ name: 'create_business_object', arguments: {} });
  assert.equal(unknownWrite.isError, true);
  const deleteAttempt = await fetch(`${endpoint}/mcp`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  assert.equal(deleteAttempt.status, 405);

  summary = {
    result: 'PASS',
    endpoint,
    health,
    deployment: { mcpVersion: health.version, mode: health.mode, unifiedApiVersion: manifest.service_version },
    toolCount: toolNames.length,
    toolNames,
    allToolsReadOnly: true,
    parityChecks: toolNames.length,
    registryVersion: manifest.registry_version,
    registryObjectCount: Object.keys(manifest.data.objects).length,
    cockpitProjectCount: cockpit.data.totals.projects,
    emptyProjectDetailParity: emptyProjectDetail,
    centralTotals: central.data.totals,
    frontend: { pageKey, blockCount: page.data.blocks.length, partial: page.data.completeness.partial },
    negative: { unknownWriteToolRejected: true, deleteMethodStatus: deleteAttempt.status },
    boundaries: {
      businessRecordWrites: 0,
      nocobaseDirectCallsFromMcpAcceptance: 0,
      productionTouched: false,
      oauthTokensRevokedAfterTest: false,
      secretValuesRecorded: false,
    },
  };
} finally {
  if (client) await client.close().catch(() => {});
  const revocationStatuses = [];
  for (const token of [tokens.access_token, tokens.refresh_token]) {
    if (!token) continue;
    const response = await fetch(metadata.revocation_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ token, client_id: registration.client_id }),
    }).catch(() => null);
    revocationStatuses.push(response?.status ?? 0);
  }
  if (summary) {
    assert.deepEqual(revocationStatuses, [200, 200]);
    const revokedAccess = await fetch(`${endpoint}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${tokens.access_token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(revokedAccess.status, 401);
    summary.boundaries.oauthTokensRevokedAfterTest = true;
    summary.negative.revokedAccessStatus = revokedAccess.status;
    summary.oauth = { revocationStatuses };
    console.log(JSON.stringify(summary, null, 2));
  }
}
