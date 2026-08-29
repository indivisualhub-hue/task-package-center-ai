import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const here = dirname(fileURLToPath(import.meta.url));
const auditRoot = resolve(here, '..', '..');
const evidencePath = resolve(auditRoot, 'evidence', 'u2-r3', 'remote-live-mcp-sanitized.json');
const endpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const nocobase = 'https://nocobase-app-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const adminKeychainService = 'com.indivisual.nocobase.staging.20260809';

function keychain(service, account) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function form(values) {
  return new URLSearchParams(values).toString();
}

async function nocobaseRequest(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${nocobase}${path}`, {
    method,
    headers: {
      Accept: 'application/json', 'X-Timezone': '+08:00', 'X-Locale': 'zh-CN',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  return { ok: response.ok, status: response.status, payload };
}

function rows(response) {
  if (Array.isArray(response.payload?.data)) return response.payload.data;
  if (Array.isArray(response.payload?.data?.rows)) return response.payload.data.rows;
  if (Array.isArray(response.payload?.rows)) return response.payload.rows;
  return [];
}

function toolJson(result) {
  assert.equal(result.isError, undefined);
  return JSON.parse(result.content[0].text);
}

const healthResponse = await fetch(`${endpoint}/healthz`);
assert.equal(healthResponse.status, 200);
const health = await healthResponse.json();
assert.equal(health.mode, 'read_only');

const metadataResponse = await fetch(`${endpoint}/.well-known/oauth-authorization-server`);
assert.equal(metadataResponse.status, 200);
const metadata = await metadataResponse.json();
assert.equal(metadata.issuer, `${endpoint}/`);
const registrationResponse = await fetch(metadata.registration_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    redirect_uris: [callback], token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_name: 'U2 remote acceptance probe',
  }),
});
assert.equal(registrationResponse.status, 201);
const registration = await registrationResponse.json();
const untrustedRegistration = await fetch(metadata.registration_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    redirect_uris: ['https://attacker.example/callback'], token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code'], response_types: ['code'], client_name: 'U2-R2 untrusted probe',
  }),
});
assert.equal(untrustedRegistration.status, 400);
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const authorizeUrl = new URL(metadata.authorization_endpoint);
for (const [key, value] of Object.entries({
  response_type: 'code', client_id: registration.client_id, redirect_uri: callback,
  scope: 'mcp:read offline_access', state: 'u2-remote', code_challenge: challenge,
  code_challenge_method: 'S256', resource: `${endpoint}/mcp`,
})) authorizeUrl.searchParams.set(key, value);
const authorization = await fetch(authorizeUrl, { redirect: 'manual' });
assert.equal(authorization.status, 302);
const callbackUrl = new URL(authorization.headers.get('location'));
assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
assert.equal(callbackUrl.searchParams.get('state'), 'u2-remote');
const tokenResponse = await fetch(metadata.token_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: form({
    grant_type: 'authorization_code', code: callbackUrl.searchParams.get('code'), client_id: registration.client_id,
    redirect_uri: callback, code_verifier: verifier, resource: `${endpoint}/mcp`,
  }),
});
assert.equal(tokenResponse.status, 200);
const tokens = await tokenResponse.json();
assert.ok(tokens.access_token);
assert.ok(tokens.refresh_token);

const signIn = await nocobaseRequest('/api/auth:signIn', {
  method: 'POST',
  body: {
    account: keychain(adminKeychainService, 'admin_username'),
    password: keychain(adminKeychainService, 'admin_password'),
  },
});
assert.equal(signIn.ok, true);
const adminToken = signIn.payload?.data?.token;
const countCollections = {
  projects: 'ai_core_v01_projects', objectives: 'ai_core_v01_objectives', tasks: 'ai_core_v01_tasks',
  decisions: 'ai_core_v01_decisions', risks: 'ai_core_v01_risks', change_proposals: 'ai_core_v01_change_proposals',
  evidences: 'ai_core_v01_evidences', agents: 'ai_core_v01_agents', requirements: 'ai_se_v01_requirements',
  features: 'ai_se_v01_features', work_packages: 'ai_se_v01_work_packages', tests: 'ai_se_v01_tests',
  bugs: 'ai_se_v01_bugs', releases: 'ai_se_v01_releases',
};
const independentCounts = {};
for (const [name, collection] of Object.entries(countCollections)) {
  const response = await nocobaseRequest(`/api/${collection}:list?pageSize=1000&fields=id`, { token: adminToken });
  assert.equal(response.ok, true);
  independentCounts[name] = rows(response).length;
}

const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
  requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
});
const client = new Client({ name: 'u2-remote-test', version: '1.0.0' });
await client.connect(transport);
const tools = await client.listTools();
const manifest = toolJson(await client.callTool({ name: 'get_business_object_manifest', arguments: {} }));
assert.equal(manifest.object_count, 27);
assert.equal(manifest.registry_version, 'bo-registry-sha256-ebcdb647e6b7b48ed05891b0');
const genericTasks = toolJson(await client.callTool({ name: 'query_business_objects', arguments: { objectType: 'tasks', pageSize: 2 } }));
const genericTaskExact = genericTasks.items[0]
  ? toolJson(await client.callTool({ name: 'get_business_object_exact', arguments: { objectType: 'tasks', recordId: genericTasks.items[0].id } }))
  : null;
const overview = toolJson(await client.callTool({ name: 'get_cockpit_overview', arguments: { recentLimit: 8 } }));
for (const name of ['projects', 'objectives', 'tasks', 'decisions', 'risks', 'change_proposals', 'evidences', 'agents']) {
  assert.equal(overview.totals[name], independentCounts[name]);
}
const projectDetail = toolJson(await client.callTool({
  name: 'get_project_detail', arguments: { project: overview.projects[0].name, includeSoftwareEngineering: true },
}));
const domainStatus = toolJson(await client.callTool({
  name: 'get_domain_and_workflow_status', arguments: { domain: 'software_engineering', includeWorkflowHealth: true },
}));
for (const name of ['requirements', 'features', 'work_packages', 'tests', 'bugs', 'releases']) {
  assert.equal(domainStatus.objects[name].count, independentCounts[name]);
}
const unknownWrite = await client.callTool({ name: 'create_task', arguments: {} });
const usersRead = await client.callTool({ name: 'list_project_os_objects', arguments: { objectType: 'users' } });
const sensitiveQuery = await client.callTool({
  name: 'list_project_os_objects', arguments: { objectType: 'projects', query: 'api_key:show' },
});
assert.equal(unknownWrite.isError, true);
assert.equal(usersRead.isError, true);
assert.equal(sensitiveQuery.isError, true);
await client.close();
const deleteAttempt = await fetch(`${endpoint}/mcp`, {
  method: 'DELETE', headers: { Authorization: `Bearer ${tokens.access_token}` },
});
assert.equal(deleteAttempt.status, 405);
const revokeResponse = await fetch(metadata.revocation_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: form({ token: tokens.access_token, client_id: registration.client_id }),
});
assert.equal(revokeResponse.status, 200);
const revokeRefreshResponse = await fetch(metadata.revocation_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: form({ token: tokens.refresh_token, client_id: registration.client_id }),
});
assert.equal(revokeRefreshResponse.status, 200);
const afterRevoke = await fetch(`${endpoint}/mcp`, {
  method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${tokens.access_token}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
});
assert.equal(afterRevoke.status, 401);
const removedApprovalRoute = await fetch(`${endpoint}/oauth/approve`, { method: 'POST' });
assert.equal(removedApprovalRoute.status, 404);

const evidence = {
  taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2-R3', generatedAt: new Date().toISOString(), result: 'PASS',
  endpoint, health, oauth: {
    discoveryStatus: metadataResponse.status, dcrStatus: registrationResponse.status,
    autoAuthorizationStatus: authorization.status, approvalPageRequired: false,
    tokenStatus: tokenResponse.status, refreshTokenIssued: true, refreshTokenRevokedAfterTest: true,
    secretValuesRecorded: false,
  },
  toolSchemas: tools.tools.map((tool) => ({ name: tool.name, inputSchema: tool.inputSchema, annotations: tool.annotations })),
  positive: { manifest, genericTasks, genericTaskExact, overview, projectDetail, domainStatus },
  independentNocoBaseCounts: independentCounts, reconciliation: 'exact_match',
  negative: {
    unknownWriteToolRejected: true, usersObjectRejected: true, sensitiveQueryRejected: true,
    untrustedRedirectRegistrationStatus: untrustedRegistration.status,
    approvalRouteRemovedStatus: removedApprovalRoute.status,
    deleteMethodStatus: deleteAttempt.status, revokedTokenStatus: afterRevoke.status, nocobaseMutationRequests: 0,
  },
  boundaries: { productionTouched: false, businessRecordWrites: 0, connectorCreated: false, secretValuesRecorded: false },
};
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({
  result: 'PASS', evidencePath, endpoint, toolCount: tools.tools.length,
  totals: overview.totals, projectTested: projectDetail.project.name,
  registryVersion: manifest.registry_version, objectCount: manifest.object_count,
  workflowSummaryExposed: domainStatus.workflow_summary.exposed, negative: evidence.negative,
}, null, 2));
