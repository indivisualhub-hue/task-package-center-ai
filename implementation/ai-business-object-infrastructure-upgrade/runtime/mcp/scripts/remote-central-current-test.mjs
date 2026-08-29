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
const evidencePath = resolve(auditRoot, 'evidence', 'zt-v1-mcp-read-20260813', 'remote-current-final-sanitized.json');
const endpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const nocobase = 'https://nocobase-app-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const adminKeychainService = 'com.indivisual.nocobase.staging.20260809';
const centralCollections = {
  sections: 'zt_v01_sections', projects: 'zt_v01_projects', project_stages: 'zt_v01_project_stages',
  work_items: 'zt_v01_work_items', milestones: 'zt_v01_milestones', activity_logs: 'zt_v01_activity_logs',
  artifacts: 'zt_v01_artifacts', reference_documents: 'zt_v01_reference_documents', global_rules: 'zt_v01_global_rules',
};

function keychain(account) {
  return execFileSync('security', ['find-generic-password', '-s', adminKeychainService, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}
function form(values) { return new URLSearchParams(values).toString(); }
function rows(payload) {
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.rows)) return payload.data.rows;
  return [];
}
function toolJson(result) {
  assert.equal(result.isError, undefined);
  return JSON.parse(result.content[0].text);
}

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${nocobase}${path}`, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Timezone': '+08:00', 'X-Locale': 'zh-CN', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  assert.equal(response.ok, true, `${path} ${response.status}`);
  return payload;
}

const healthResponse = await fetch(`${endpoint}/healthz`);
assert.equal(healthResponse.status, 200);
const health = await healthResponse.json();
assert.equal(health.version, '0.2.0');
assert.equal(health.mode, 'read_only');
const metadataResponse = await fetch(`${endpoint}/.well-known/oauth-authorization-server`);
assert.equal(metadataResponse.status, 200);
const metadata = await metadataResponse.json();
const registrationResponse = await fetch(metadata.registration_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    redirect_uris: [callback], token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    client_name: '中台 V1 MCP 最终当前态验收',
  }),
});
assert.equal(registrationResponse.status, 201);
const registration = await registrationResponse.json();
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const state = randomBytes(12).toString('base64url');
const authorizeUrl = new URL(metadata.authorization_endpoint);
for (const [key, value] of Object.entries({
  response_type: 'code', client_id: registration.client_id, redirect_uri: callback,
  scope: 'mcp:read offline_access', state, code_challenge: challenge,
  code_challenge_method: 'S256', resource: `${endpoint}/mcp`,
})) authorizeUrl.searchParams.set(key, value);
const authorization = await fetch(authorizeUrl, { redirect: 'manual' });
assert.equal(authorization.status, 302);
const callbackUrl = new URL(authorization.headers.get('location'));
assert.equal(callbackUrl.searchParams.get('state'), state);
const tokenResponse = await fetch(metadata.token_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: form({
    grant_type: 'authorization_code', code: callbackUrl.searchParams.get('code'), client_id: registration.client_id,
    redirect_uri: callback, code_verifier: verifier, resource: `${endpoint}/mcp`,
  }),
});
assert.equal(tokenResponse.status, 200);
const tokens = await tokenResponse.json();

const signIn = await request('/api/auth:signIn', {
  method: 'POST', body: { account: keychain('admin_username'), password: keychain('admin_password') },
});
const adminToken = signIn?.data?.token;
assert.ok(adminToken);
const adminCounts = {};
for (const [key, collection] of Object.entries(centralCollections)) {
  adminCounts[key] = rows(await request(`/api/${collection}:list?pageSize=1000&fields=id`, { token: adminToken })).length;
}

const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
  requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
});
const client = new Client({ name: 'central-current-final-probe', version: '1.0.0' });
await client.connect(transport);
const tools = await client.listTools();
assert.equal(tools.tools.length, 10);
const [overview, project, baseline, references, legacy] = await Promise.all([
  client.callTool({ name: 'get_central_platform_overview', arguments: {} }).then(toolJson),
  client.callTool({ name: 'get_central_project_detail', arguments: { project: '中台 V1' } }).then(toolJson),
  client.callTool({ name: 'get_central_work_item_detail', arguments: { workItem: '中台当前技术与能力基线' } }).then(toolJson),
  client.callTool({ name: 'get_central_reference_and_rules', arguments: { section: '中台开发与迭代', reviewState: 'all' } }).then(toolJson),
  client.callTool({ name: 'get_cockpit_overview', arguments: { recentLimit: 2 } }).then(toolJson),
]);
assert.equal(overview.totals.sections, adminCounts.sections);
assert.equal(overview.totals.projects, adminCounts.projects);
assert.equal(overview.totals.project_stages, adminCounts.project_stages);
assert.equal(overview.totals.work_items, adminCounts.work_items);
assert.equal(overview.totals.milestones, adminCounts.milestones);
assert.equal(overview.totals.activity_logs, adminCounts.activity_logs);
assert.equal(overview.totals.artifacts, adminCounts.artifacts);
assert.equal(overview.totals.reference_documents, adminCounts.reference_documents);
assert.equal(overview.totals.global_rules, adminCounts.global_rules);
assert.equal(project.project.name, '中台 V1');
assert.equal(baseline.work_item.name, '中台当前技术与能力基线');
assert.equal(baseline.work_item.current_milestone, '中台 MCP 只读覆盖扩展');
assert.ok(baseline.activity_logs.some((row) => row.event_type === '返工' && row.event_summary.includes('遗漏 MCP 消费者表面')));
assert.ok(baseline.artifacts.some((row) => row.name === '中台 V1 MCP 只读可见性修复报告'));
assert.equal(references.reference_documents.length, 3);
assert.equal(references.global_rules.length, 8);
assert.ok(legacy.totals.projects >= 1);
const unknownWrite = await client.callTool({ name: 'update_central_work_item', arguments: {} });
const users = await client.callTool({ name: 'list_central_platform_objects', arguments: { objectType: 'users' } });
assert.equal(unknownWrite.isError, true);
assert.equal(users.isError, true);
await client.close();

for (const token of [tokens.access_token, tokens.refresh_token]) {
  const response = await fetch(metadata.revocation_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ token, client_id: registration.client_id }),
  });
  assert.equal(response.status, 200);
}

const evidence = {
  capturedAt: new Date().toISOString(), result: 'PASS', endpoint, health,
  toolNames: tools.tools.map((tool) => tool.name).sort(),
  adminCounts, mcpCounts: overview.totals,
  project: { id: project.project.id, name: project.project.name, stageCount: project.project_stages.length, workItemCount: project.work_items.length },
  baseline: { id: baseline.work_item.id, name: baseline.work_item.name, currentMilestone: baseline.work_item.current_milestone, milestoneCount: baseline.milestones.length, activityCount: baseline.activity_logs.length, artifactCount: baseline.artifacts.length, repairActivityRead: true, repairArtifactRead: true },
  references: { documentCount: references.reference_documents.length, ruleCount: references.global_rules.length, dueCount: references.reference_documents.filter((row) => row.computed_review_due).length },
  legacyOverviewReadable: true,
  negative: { unknownWriteRejected: true, usersRejected: true },
  boundaries: { tokensRevokedAfterTest: true, secretsRecorded: false, nocobaseWrites: 0, productionTouched: false },
};
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({ result: evidence.result, evidencePath, health: evidence.health, toolCount: evidence.toolNames.length, adminCounts: evidence.adminCounts, mcpCounts: evidence.mcpCounts, project: evidence.project, baseline: evidence.baseline, references: evidence.references, negative: evidence.negative, boundaries: evidence.boundaries }, null, 2));
