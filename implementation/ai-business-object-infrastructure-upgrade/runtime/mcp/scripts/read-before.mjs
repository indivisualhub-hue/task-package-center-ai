import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const outputPath = resolve(root, 'evidence', 'u2', 'before-sanitized.json');
const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const keychainService = 'com.indivisual.nocobase.staging.20260809';
const allowedPrefixes = ['ai_core_v01_', 'ai_se_v01_', 'ai_governance_v01_'];
const allowedExact = new Set(['ai_governance_rules']);
const summaryExact = new Set(['workflows', 'executions', 'desktopRoutes']);
const targetAssets = {
  roleName: 'chatgpt_project_os_readonly_v01',
  username: 'chatgpt_project_os_readonly_v01',
  apiKeyTitle: 'chatgpt_project_os_readonly_mcp_v01',
};

function keychain(account) {
  return execFileSync('security', [
    'find-generic-password', '-s', keychainService, '-a', account, '-w',
  ], { encoding: 'utf8' }).trim();
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function sha256(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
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
  const payload = response.payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.rows)) return payload.data.rows;
  if (Array.isArray(payload?.rows)) return payload.rows;
  return [];
}

function requireOk(label, response) {
  if (!response.ok) throw new Error(`${label}_status_${response.status}`);
}

function allowedCollection(name) {
  return allowedExact.has(name) || allowedPrefixes.some((prefix) => name.startsWith(prefix));
}

const signIn = await request('/api/auth:signIn', {
  method: 'POST',
  body: { account: keychain('admin_username'), password: keychain('admin_password') },
});
requireOk('sign_in', signIn);
const adminToken = signIn.payload?.data?.token;
if (!adminToken) throw new Error('sign_in_token_missing');

const [metaResponse, workflowsResponse, routesResponse, versionResponse] = await Promise.all([
  request('/api/collections:listMeta', { token: adminToken }),
  request('/api/workflows:list?pageSize=500&sort=id', { token: adminToken }),
  request('/api/desktopRoutes:list?pageSize=500&sort=id', { token: adminToken }),
  request('/api/app:getVersion', { token: adminToken }),
]);
for (const [label, response] of Object.entries({
  meta: metaResponse,
  workflows: workflowsResponse,
  routes: routesResponse,
})) requireOk(label, response);

const metas = rows(metaResponse)
  .filter((item) => allowedCollection(item.name))
  .sort((a, b) => String(a.name).localeCompare(String(b.name)));

const summarySchemas = Object.fromEntries(rows(metaResponse)
  .filter((item) => summaryExact.has(item.name))
  .map((item) => [item.name, {
    fields: (item.fields ?? []).map((field) => canonical({
      name: field.name,
      type: field.type,
      interface: field.interface,
      target: field.target,
      foreignKey: field.foreignKey,
    })).sort((a, b) => String(a.name).localeCompare(String(b.name))),
  }])
  .sort(([left], [right]) => left.localeCompare(right)));

const collections = {};
for (const meta of metas) {
  const listResponse = await request(`/api/${encodeURIComponent(meta.name)}:list?pageSize=1000&sort=id`, { token: adminToken });
  requireOk(`list_${meta.name}`, listResponse);
  const data = rows(listResponse).sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0));
  const fields = (meta.fields ?? []).map((field) => canonical({
    name: field.name,
    type: field.type,
    interface: field.interface,
    target: field.target,
    foreignKey: field.foreignKey,
    through: field.through,
    sourceKey: field.sourceKey,
    targetKey: field.targetKey,
  })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  collections[meta.name] = {
    count: data.length,
    fields,
    recordsSha256: sha256(data),
    schemaSha256: sha256({ name: meta.name, fields }),
  };
}

async function exactCollision(resource, filter) {
  const query = encodeURIComponent(JSON.stringify(filter));
  const response = await request(`/api/${resource}:list?pageSize=2&filter=${query}`, { token: adminToken });
  return { status: response.status, count: response.ok ? rows(response).length : null };
}

const [roleCollision, userCollision, apiKeyCollision] = await Promise.all([
  exactCollision('roles', { name: targetAssets.roleName }),
  exactCollision('users', { username: targetAssets.username }),
  exactCollision('apiKeys', { name: targetAssets.apiKeyTitle }),
]);

const workflows = rows(workflowsResponse)
  .filter((item) => /^ai_(?:core|se|governance)_v0?1_/i.test(String(item.title ?? '')))
  .map((item) => ({
    id: item.id,
    title: item.title,
    enabled: item.enabled,
    type: item.type,
    updatedAt: item.updatedAt ?? null,
  }))
  .sort((a, b) => String(a.title).localeCompare(String(b.title)));

const routes = rows(routesResponse)
  .filter((item) => /Project OS|Software Engineering|Governance|驾驶舱/i.test(JSON.stringify(item.title ?? '')))
  .map((item) => ({
    id: item.id,
    parentId: item.parentId ?? null,
    type: item.type,
    title: item.title,
    hidden: item.hidden ?? false,
  }))
  .sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0));

const output = {
  taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2',
  generatedAt: new Date().toISOString(),
  target: baseUrl,
  version: versionResponse.ok
    ? versionResponse.payload?.data?.version ?? versionResponse.payload?.data ?? null
    : 'unknown',
  versionEndpointStatus: versionResponse.status,
  exactAuthorizedNamespaces: [...allowedPrefixes, ...allowedExact],
  collections,
  summarySchemas,
  workflows: { count: workflows.length, sha256: sha256(workflows), items: workflows },
  cockpitRoutes: { count: routes.length, sha256: sha256(routes), items: routes },
  targetAssetCollision: {
    role: roleCollision,
    user: userCollision,
    apiKey: apiKeyCollision,
  },
  boundaries: {
    method: 'read_only',
    writesPerformed: 0,
    secretsPersisted: false,
    systemIdentityRowsReturned: 0,
    productionTouched: false,
  },
};
output.businessDataFingerprint = sha256(Object.fromEntries(Object.entries(collections).map(([name, item]) => [name, {
  count: item.count,
  recordsSha256: item.recordsSha256,
  schemaSha256: item.schemaSha256,
}])));

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({
  result: Object.values(output.targetAssetCollision).every((item) => item.status === 200 && item.count === 0) ? 'PASS' : 'BLOCKED',
  evidencePath: outputPath,
  collectionCounts: Object.fromEntries(Object.entries(collections).map(([name, item]) => [name, item.count])),
  targetAssetCollision: output.targetAssetCollision,
  workflowCount: workflows.length,
  cockpitRouteCount: routes.length,
  businessDataFingerprint: output.businessDataFingerprint,
  boundaries: output.boundaries,
}, null, 2));
