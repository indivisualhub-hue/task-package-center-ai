import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const phase = process.argv[2];
if (!['prepare', 'verify', 'cleanup'].includes(phase)) throw new Error('usage: prepare|verify|cleanup');

const here = dirname(fileURLToPath(import.meta.url));
const auditRoot = resolve(here, '..', '..');
const evidencePath = resolve(auditRoot, 'evidence', 'zt-v1-mcp-read-20260813', 'remote-deploy-continuity-sanitized.json');
const endpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const nocobase = 'https://nocobase-app-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const probeKeychainService = 'com.indivisual.nocobase.central-mcp-deploy-probe.20260813';
const adminKeychainService = 'com.indivisual.nocobase.staging.20260809';
const accounts = ['client_id', 'access_token', 'refresh_token'];

const legacyTools = [
  'get_cockpit_overview',
  'get_domain_and_workflow_status',
  'get_project_detail',
  'list_project_os_objects',
];
const centralTools = [
  'get_central_platform_overview',
  'get_central_project_detail',
  'get_central_reference_and_rules',
  'get_central_section_detail',
  'get_central_work_item_detail',
  'list_central_platform_objects',
];
const centralCollections = {
  central_sections: 'zt_v01_sections',
  central_projects: 'zt_v01_projects',
  central_project_stages: 'zt_v01_project_stages',
  central_work_items: 'zt_v01_work_items',
  central_milestones: 'zt_v01_milestones',
  central_activity_logs: 'zt_v01_activity_logs',
  central_artifacts: 'zt_v01_artifacts',
  central_reference_documents: 'zt_v01_reference_documents',
  central_global_rules: 'zt_v01_global_rules',
};

function keychainSet(account, value) {
  execFileSync('security', ['add-generic-password', '-U', '-s', probeKeychainService, '-a', account, '-w', value], { stdio: 'ignore' });
}

function keychainGet(service, account) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function keychainDelete(account) {
  try { execFileSync('security', ['delete-generic-password', '-s', probeKeychainService, '-a', account], { stdio: 'ignore' }); } catch { /* already clean */ }
}

function cleanup() {
  for (const account of accounts) keychainDelete(account);
}

function form(values) {
  return new URLSearchParams(values).toString();
}

function toolJson(result) {
  assert.equal(result.isError, undefined);
  return JSON.parse(result.content[0].text);
}

function rows(payload) {
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.rows)) return payload.data.rows;
  if (Array.isArray(payload?.rows)) return payload.rows;
  return [];
}

function readEvidence() {
  try { return JSON.parse(readFileSync(evidencePath, 'utf8')); } catch { return {}; }
}

function writeEvidence(value) {
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

async function oauthMetadata() {
  const response = await fetch(`${endpoint}/.well-known/oauth-authorization-server`);
  assert.equal(response.status, 200);
  return response.json();
}

async function register(meta) {
  const response = await fetch(meta.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [callback],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: '中台 V1 MCP 部署连续性验收',
    }),
  });
  assert.equal(response.status, 201);
  return response.json();
}

async function authorize(meta, clientId) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(12).toString('base64url');
  const url = new URL(meta.authorization_endpoint);
  for (const [key, value] of Object.entries({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: callback,
    scope: 'mcp:read offline_access',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${endpoint}/mcp`,
  })) url.searchParams.set(key, value);
  const response = await fetch(url, { redirect: 'manual' });
  assert.equal(response.status, 302);
  const callbackUrl = new URL(response.headers.get('location'));
  assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
  assert.equal(callbackUrl.searchParams.get('state'), state);
  const tokenResponse = await fetch(meta.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
      grant_type: 'authorization_code',
      code: callbackUrl.searchParams.get('code'),
      client_id: clientId,
      redirect_uri: callback,
      code_verifier: verifier,
      resource: `${endpoint}/mcp`,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  return tokenResponse.json();
}

async function refresh(meta, clientId, refreshToken) {
  return fetch(meta.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
      resource: `${endpoint}/mcp`,
    }),
  });
}

async function revoke(meta, clientId, token) {
  const response = await fetch(meta.revocation_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ token, client_id: clientId }),
  });
  assert.equal(response.status, 200);
}

async function connect(accessToken, name) {
  const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(transport);
  return client;
}

async function nocobaseRequest(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${nocobase}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Timezone': '+08:00',
      'X-Locale': 'zh-CN',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  assert.equal(response.ok, true, `${path} status ${response.status}`);
  return payload;
}

if (phase === 'cleanup') {
  cleanup();
  console.log(JSON.stringify({ result: 'PASS', temporaryKeychainSecretsRemoved: true }));
} else if (phase === 'prepare') {
  cleanup();
  const healthResponse = await fetch(`${endpoint}/healthz`);
  assert.equal(healthResponse.status, 200);
  const health = await healthResponse.json();
  assert.equal(health.version, '0.1.7');
  const meta = await oauthMetadata();
  const registration = await register(meta);
  const tokens = await authorize(meta, registration.client_id);
  assert.ok(tokens.access_token);
  assert.ok(tokens.refresh_token);
  const client = await connect(tokens.access_token, 'central-predeploy-probe');
  const toolNames = (await client.listTools()).tools.map((tool) => tool.name).sort();
  assert.deepEqual(toolNames, legacyTools);
  const legacyOverview = toolJson(await client.callTool({ name: 'get_cockpit_overview', arguments: { recentLimit: 2 } }));
  await client.close();
  keychainSet('client_id', registration.client_id);
  keychainSet('access_token', tokens.access_token);
  keychainSet('refresh_token', tokens.refresh_token);
  writeEvidence({
    capturedAt: new Date().toISOString(),
    result: 'PREDEPLOY_PASS',
    endpoint,
    predeploy: {
      healthVersion: health.version,
      toolNames,
      legacyOverviewReadable: true,
      legacyTotals: legacyOverview.totals,
      oauthAccessStoredTemporarilyInMacOsKeychain: true,
    },
    boundaries: { secretsRecorded: false, productionTouched: false, nocobaseCollectionWrites: 0 },
  });
  console.log(JSON.stringify({ result: 'PREDEPLOY_PASS', healthVersion: health.version, toolNames, legacyOverviewReadable: true, secretsRecorded: false }, null, 2));
} else {
  const healthResponse = await fetch(`${endpoint}/healthz`);
  assert.equal(healthResponse.status, 200);
  const health = await healthResponse.json();
  assert.equal(health.version, '0.2.0');
  assert.equal(health.mode, 'read_only');

  const clientId = keychainGet(probeKeychainService, 'client_id');
  const predeployAccess = keychainGet(probeKeychainService, 'access_token');
  const predeployRefresh = keychainGet(probeKeychainService, 'refresh_token');
  const client = await connect(predeployAccess, 'central-postdeploy-probe');
  const tools = await client.listTools();
  const toolNames = tools.tools.map((tool) => tool.name).sort();
  assert.deepEqual(toolNames, [...legacyTools, ...centralTools].sort());

  const [overview, section, project, work, references, legacyOverview] = await Promise.all([
    client.callTool({ name: 'get_central_platform_overview', arguments: {} }).then(toolJson),
    client.callTool({ name: 'get_central_section_detail', arguments: { section: '中台开发与迭代' } }).then(toolJson),
    client.callTool({ name: 'get_central_project_detail', arguments: { project: '中台 V1' } }).then(toolJson),
    client.callTool({ name: 'get_central_work_item_detail', arguments: { workItem: '工作事项生命周期设计与落地' } }).then(toolJson),
    client.callTool({ name: 'get_central_reference_and_rules', arguments: { section: '中台开发与迭代', reviewState: 'all' } }).then(toolJson),
    client.callTool({ name: 'get_cockpit_overview', arguments: { recentLimit: 2 } }).then(toolJson),
  ]);

  const adminSignIn = await nocobaseRequest('/api/auth:signIn', {
    method: 'POST',
    body: {
      account: keychainGet(adminKeychainService, 'admin_username'),
      password: keychainGet(adminKeychainService, 'admin_password'),
    },
  });
  const adminToken = adminSignIn?.data?.token;
  assert.ok(adminToken);
  const independentCounts = {};
  const listChecks = {};
  for (const [objectType, collection] of Object.entries(centralCollections)) {
    const adminRows = rows(await nocobaseRequest(`/api/${collection}:list?pageSize=1000&fields=id`, { token: adminToken }));
    independentCounts[objectType] = adminRows.length;
    const listed = toolJson(await client.callTool({ name: 'list_central_platform_objects', arguments: { objectType, pageSize: 50 } }));
    listChecks[objectType] = listed.total;
    assert.equal(listed.total, adminRows.length);
  }
  assert.equal(overview.totals.sections, independentCounts.central_sections);
  assert.equal(overview.totals.projects, independentCounts.central_projects);
  assert.equal(overview.totals.project_stages, independentCounts.central_project_stages);
  assert.equal(overview.totals.work_items, independentCounts.central_work_items);
  assert.equal(overview.totals.milestones, independentCounts.central_milestones);
  assert.equal(overview.totals.activity_logs, independentCounts.central_activity_logs);
  assert.equal(overview.totals.artifacts, independentCounts.central_artifacts);
  assert.equal(overview.totals.reference_documents, independentCounts.central_reference_documents);
  assert.equal(overview.totals.global_rules, independentCounts.central_global_rules);
  assert.equal(section.section.name, '中台开发与迭代');
  assert.equal(project.project.name, '中台 V1');
  assert.equal(work.work_item.name, '工作事项生命周期设计与落地');
  assert.equal(project.project_stages.length, 4);
  assert.equal(references.reference_documents.length, 3);
  assert.equal(references.global_rules.length, 8);
  assert.ok(legacyOverview.totals.projects >= 1);

  const unknownWrite = await client.callTool({ name: 'create_central_work_item', arguments: {} });
  const invalidObject = await client.callTool({ name: 'list_central_platform_objects', arguments: { objectType: 'users' } });
  const sensitiveQuery = await client.callTool({ name: 'list_central_platform_objects', arguments: { objectType: 'central_work_items', query: 'api_key:show' } });
  assert.equal(unknownWrite.isError, true);
  assert.equal(invalidObject.isError, true);
  assert.equal(sensitiveQuery.isError, true);
  await client.close();

  const deleteAttempt = await fetch(`${endpoint}/mcp`, { method: 'DELETE', headers: { Authorization: `Bearer ${predeployAccess}` } });
  assert.equal(deleteAttempt.status, 405);
  const meta = await oauthMetadata();
  const refreshResponse = await refresh(meta, clientId, predeployRefresh);
  assert.equal(refreshResponse.status, 200);
  const rotated = await refreshResponse.json();
  assert.ok(rotated.access_token);
  assert.ok(rotated.refresh_token);
  const refreshedClient = await connect(rotated.access_token, 'central-refreshed-token-probe');
  const refreshedOverview = toolJson(await refreshedClient.callTool({ name: 'get_central_platform_overview', arguments: {} }));
  await refreshedClient.close();
  assert.equal(refreshedOverview.totals.work_items, overview.totals.work_items);

  await revoke(meta, clientId, predeployAccess);
  await revoke(meta, clientId, rotated.access_token);
  await revoke(meta, clientId, rotated.refresh_token);
  const revokedStatus = (await fetch(`${endpoint}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${predeployAccess}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  })).status;
  assert.equal(revokedStatus, 401);

  const evidence = readEvidence();
  evidence.completedAt = new Date().toISOString();
  evidence.result = 'PASS';
  evidence.postdeploy = {
    healthVersion: health.version,
    mode: health.mode,
    predeployAccessStillValidAfterDeploy: true,
    predeployRefreshStillValidAfterDeploy: true,
    toolNames,
    toolCount: toolNames.length,
    independentCounts,
    mcpListCounts: listChecks,
    overviewTotals: overview.totals,
    section: { id: section.section.id, name: section.section.name },
    project: { id: project.project.id, name: project.project.name, stageCount: project.project_stages.length, workItemCount: project.work_items.length },
    workItem: { id: work.work_item.id, name: work.work_item.name, milestoneCount: work.milestones.length, activityCount: work.activity_logs.length, artifactCount: work.artifacts.length },
    references: { documentCount: references.reference_documents.length, ruleCount: references.global_rules.length },
    legacyOverviewStillReadable: true,
    oauthTokensRevokedAfterTest: true,
    revokedAccessStatus: revokedStatus,
  };
  evidence.negative = {
    unknownWriteToolRejected: true,
    usersObjectRejected: true,
    sensitiveQueryRejected: true,
    deleteMethodStatus: deleteAttempt.status,
  };
  evidence.boundaries = {
    secretsRecorded: false,
    productionTouched: false,
    nocobaseCollectionWrites: 0,
    arbitraryCollectionProxyAdded: false,
    temporaryKeychainSecretsRemoved: true,
  };
  writeEvidence(evidence);
  cleanup();
  console.log(JSON.stringify({
    result: evidence.result,
    evidencePath,
    healthVersion: health.version,
    predeployOAuthContinuity: true,
    toolCount: toolNames.length,
    toolNames,
    independentCounts,
    overviewTotals: overview.totals,
    section: evidence.postdeploy.section,
    project: evidence.postdeploy.project,
    workItem: evidence.postdeploy.workItem,
    references: evidence.postdeploy.references,
    negative: evidence.negative,
    boundaries: evidence.boundaries,
  }, null, 2));
}
