import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createRuntime, loadConfig } from '../src/server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const auditRoot = resolve(here, '..', '..');
const evidencePath = resolve(auditRoot, 'evidence', 'u2-r3', 'local-live-mcp-sanitized.json');
const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminKeychainService = 'com.indivisual.nocobase.staging.20260809';
const sidecarKeychainService = 'com.indivisual.nocobase.chatgpt-readonly-mcp.20260811';

function keychain(service, account) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close((error) => error ? reject(error) : resolvePort(address.port));
    });
  });
}

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Timezone': '+08:00',
      'X-Locale': 'zh-CN',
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

function parseTool(result) {
  assert.equal(result.isError, undefined);
  return JSON.parse(result.content[0].text).data;
}

const adminSignIn = await request('/api/auth:signIn', {
  method: 'POST',
  body: {
    account: keychain(adminKeychainService, 'admin_username'),
    password: keychain(adminKeychainService, 'admin_password'),
  },
});
assert.equal(adminSignIn.ok, true);
const adminToken = adminSignIn.payload?.data?.token;
assert.ok(adminToken);

const countCollections = {
  projects: 'ai_core_v01_projects', objectives: 'ai_core_v01_objectives', tasks: 'ai_core_v01_tasks',
  decisions: 'ai_core_v01_decisions', risks: 'ai_core_v01_risks', change_proposals: 'ai_core_v01_change_proposals',
  evidences: 'ai_core_v01_evidences', agents: 'ai_core_v01_agents', requirements: 'ai_se_v01_requirements',
  features: 'ai_se_v01_features', work_packages: 'ai_se_v01_work_packages', tests: 'ai_se_v01_tests',
  bugs: 'ai_se_v01_bugs', releases: 'ai_se_v01_releases', governance_rules: 'ai_governance_rules',
};
const independentCounts = {};
for (const [name, collection] of Object.entries(countCollections)) {
  const response = await request(`/api/${collection}:list?pageSize=1000&fields=id`, { token: adminToken });
  assert.equal(response.ok, true);
  independentCounts[name] = rows(response).length;
}

const port = await freePort();
const localBase = `http://127.0.0.1:${port}`;
const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-mcp-live-'));
const config = loadConfig({
  NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), PUBLIC_BASE_URL: localBase,
  UNIFIED_API_BASE_URL: process.env.UNIFIED_API_BASE_URL,
  UNIFIED_API_READ_KEY: process.env.UNIFIED_API_READ_KEY,
  MCP_AUTH_SIGNING_SECRET: keychain(sidecarKeychainService, 'mcp_auth_signing_secret'),
  MCP_AUTH_STATE_PATH: join(stateRoot, 'oauth-state.json'),
  MCP_TRUSTED_REDIRECT_URIS: `${localBase}/callback`,
});
const runtime = createRuntime(config);
await runtime.listen();
try {
  const registered = await runtime.oauth.registerClient({
    redirect_uris: [`${localBase}/callback`],
    token_endpoint_auth_method: 'none',
    client_name: 'U2 local live test',
  });
  const tokens = await runtime.oauth.issueTokens(registered.client_id, ['mcp:read']);
  const transport = new StreamableHTTPClientTransport(new URL(`${localBase}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  });
  const client = new Client({ name: 'u2-local-live-test', version: '1.0.0' });
  await client.connect(transport);
  const tools = await client.listTools();
  const overview = parseTool(await client.callTool({ name: 'get_cockpit_overview', arguments: { recentLimit: 8 } }));
  for (const name of ['projects', 'objectives', 'tasks', 'decisions', 'risks', 'change_proposals', 'evidences', 'agents']) {
    assert.equal(overview.totals[name], independentCounts[name]);
  }
  assert.ok(overview.projects.length > 0);
  const projectDetail = parseTool(await client.callTool({
    name: 'get_project_detail',
    arguments: { project: overview.projects[0].name, includeSoftwareEngineering: true },
  }));
  assert.equal(projectDetail.project.name, overview.projects[0].name);
  const domainStatus = parseTool(await client.callTool({
    name: 'get_domain_and_workflow_status', arguments: { domain: 'software_engineering', includeWorkflowHealth: true },
  }));
  for (const name of ['requirements', 'features', 'work_packages', 'tests', 'bugs', 'releases']) {
    assert.equal(domainStatus.objects[name].count, independentCounts[name]);
  }
  const unknownWrite = await client.callTool({ name: 'create_task', arguments: { title: 'forbidden' } });
  const usersRead = await client.callTool({ name: 'list_project_os_objects', arguments: { objectType: 'users' } });
  const sensitiveQuery = await client.callTool({
    name: 'list_project_os_objects', arguments: { objectType: 'projects', query: 'api_key:show' },
  });
  assert.equal(unknownWrite.isError, true);
  assert.equal(usersRead.isError, true);
  assert.equal(sensitiveQuery.isError, true);
  const deleteAttempt = await fetch(`${localBase}/mcp`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  assert.equal(deleteAttempt.status, 405);
  await client.close();

  const evidence = {
    taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2-R3',
    generatedAt: new Date().toISOString(),
    result: 'PASS',
    transport: 'Streamable HTTP',
    auth: 'OAuth 2.0 access token minted by the same provider; secret omitted',
    toolSchemas: tools.tools.map((tool) => ({
      name: tool.name, inputSchema: tool.inputSchema, annotations: tool.annotations,
    })),
    positive: { overview, projectDetail, domainStatus },
    independentNocoBaseCounts: independentCounts,
    reconciliation: 'exact_match',
    negative: {
      unknownWriteToolRejected: true,
      usersObjectRejected: true,
      sensitiveQueryRejected: true,
      deleteMethodStatus: deleteAttempt.status,
      nocobaseMutationRequests: 0,
    },
    boundaries: { productionTouched: false, businessRecordWrites: 0, secretValuesRecorded: false },
  };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  console.log(JSON.stringify({
    result: 'PASS', evidencePath, toolCount: tools.tools.length,
    totals: overview.totals, projectTested: overview.projects[0].name,
    workflowCount: domainStatus.workflows.length, negative: evidence.negative,
  }, null, 2));
} finally {
  await runtime.close();
  rmSync(stateRoot, { recursive: true, force: true });
}
