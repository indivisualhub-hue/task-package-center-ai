import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { permissionResources, registryManifest, REGISTRY } from '../../../registry-seed/mcp-registry-v0.2.0.mjs';
import { projectRow } from './lib/nocobase-projection.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const auditRoot = resolve(here, '..', '..');
const evidencePath = resolve(auditRoot, 'evidence', 'zt-v1-mcp-read-20260813', 'nocobase-permission-extension-sanitized.json');
const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminKeychainService = 'com.indivisual.nocobase.staging.20260809';
const readonlyKeychainService = 'com.indivisual.nocobase.chatgpt-readonly-mcp.20260811';
const roleName = 'chatgpt_project_os_readonly_v01';
const username = 'chatgpt_project_os_readonly_v01';
const centralCollections = Object.values(REGISTRY).filter((item) => item.domain === 'central_platform').map((item) => item.collection).sort();

const keychain = (service, account) => execFileSync(
  'security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' },
).trim();

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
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
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  return { ok: response.ok, status: response.status, payload };
}
const rows = (response) => Array.isArray(response.payload?.data)
  ? response.payload.data
  : Array.isArray(response.payload?.data?.rows)
    ? response.payload.data.rows
    : [];
const requireOk = (label, response) => {
  if (!response.ok) throw new Error(`${label}_status_${response.status}`);
};
const normalize = (resources) => resources.map((item) => ({
  name: item.name,
  dataSourceKey: item.dataSourceKey ?? 'main',
  usingActionsConfig: item.usingActionsConfig,
  actions: (item.actions ?? []).map((action) => ({
    name: action.name,
    fields: [...(action.fields ?? [])].sort(),
    scopeId: action.scopeId ?? null,
  })).sort((left, right) => left.name.localeCompare(right.name)),
})).sort((left, right) => left.name.localeCompare(right.name));

const adminSignIn = await request('/api/auth:signIn', {
  method: 'POST',
  body: {
    account: keychain(adminKeychainService, 'admin_username'),
    password: keychain(adminKeychainService, 'admin_password'),
  },
});
requireOk('admin_sign_in', adminSignIn);
const adminToken = adminSignIn.payload?.data?.token;
if (!adminToken) throw new Error('admin_token_missing');

const permissionUrl = `/api/dataSourcesRolesResources:list?pageSize=300&filter=${encodeURIComponent(JSON.stringify({ roleName }))}&appends=actions`;
const beforeResponse = await request(permissionUrl, { token: adminToken });
requireOk('permission_before', beforeResponse);
const before = normalize(rows(beforeResponse));
if (centralCollections.some((collection) => before.some((item) => item.name === collection))) {
  throw new Error('central_permission_already_exists');
}

const expectedResources = permissionResources();
const expectedNormalized = normalize(expectedResources);
const existingExpected = expectedNormalized.filter((expected) => before.some((item) => item.name === expected.name));
if (existingExpected.length !== before.length) throw new Error('unexpected_existing_permission_resource');
for (const existing of before) {
  const expected = expectedNormalized.find((item) => item.name === existing.name);
  if (JSON.stringify(existing) !== JSON.stringify(expected)) throw new Error(`existing_permission_drift_${existing.name}`);
}

const apply = await request(`/api/roles:applyDataPermissions?filterByTk=${encodeURIComponent(roleName)}`, {
  method: 'POST', token: adminToken, body: { dataSourceKey: 'main', resources: expectedResources },
});
requireOk('permission_apply', apply);

const afterResponse = await request(permissionUrl, { token: adminToken });
requireOk('permission_after', afterResponse);
const after = normalize(rows(afterResponse));
if (JSON.stringify(after) !== JSON.stringify(expectedNormalized)) throw new Error('permission_readback_mismatch');

const serviceSignIn = await request('/api/auth:signIn', {
  method: 'POST',
  body: { account: username, password: keychain(readonlyKeychainService, 'nocobase_service_password') },
});
requireOk('service_sign_in', serviceSignIn);
const serviceToken = serviceSignIn.payload?.data?.token;
if (!serviceToken) throw new Error('service_token_missing');

const allowedChecks = [];
for (const [type, item] of Object.entries(registryManifest()).filter(([, item]) => item.domain === 'central_platform')) {
  const response = await request(`/api/${item.collection}:list?pageSize=2&fields=${encodeURIComponent(item.fields.join(','))}`, { token: serviceToken });
  allowedChecks.push({ type, collection: item.collection, status: response.status, count: rows(response).length });
  if (!response.ok) throw new Error(`central_read_failed_${item.collection}_${response.status}`);
  for (const row of rows(response)) {
    const projected = projectRow(REGISTRY[type], row);
    if (Object.keys(projected).some((key) => ['createdBy', 'createdById', 'updatedBy', 'updatedById', 'email', 'password'].includes(key))) {
      throw new Error(`forbidden_field_after_projection_${item.collection}`);
    }
  }
}

const negativeChecks = [];
for (const collection of centralCollections) {
  for (const action of ['update', 'destroy']) {
    const response = await request(`/api/${collection}:${action}?filterByTk=-1`, {
      method: 'POST', token: serviceToken, body: action === 'update' ? { status: '已完成' } : {},
    });
    negativeChecks.push({ collection, action, status: response.status });
    if (![401, 403].includes(response.status)) throw new Error(`write_not_denied_${collection}_${action}_${response.status}`);
  }
}
for (const resource of ['users', 'roles', 'apiKeys', 'applicationPlugins', 'backups']) {
  const response = await request(`/api/${resource}:list?pageSize=1`, { token: serviceToken });
  negativeChecks.push({ resource, action: 'list', status: response.status });
  if (![401, 403].includes(response.status)) throw new Error(`sensitive_read_not_denied_${resource}_${response.status}`);
}

const evidence = {
  capturedAt: new Date().toISOString(), result: 'PASS',
  roleName, beforeResourceCount: before.length, afterResourceCount: after.length,
  addedResources: centralCollections,
  allowedChecks,
  negativeChecks,
  oldPermissionResourcesUnchanged: before.every((item) => JSON.stringify(item) === JSON.stringify(after.find((afterItem) => afterItem.name === item.name))),
  allPermissionsReadOnly: after.every((item) => item.actions.every((action) => ['list', 'get'].includes(action.name) && action.scopeId === null)),
  boundaries: {
    roleDataPermissionWrite: 1,
    collectionRecordWrites: 0,
    collectionSchemaWrites: 0,
    oauthWrites: 0,
    productionWrites: 0,
    deletes: 0,
    secretValuesRecorded: false,
  },
};
if (!evidence.oldPermissionResourcesUnchanged || !evidence.allPermissionsReadOnly) throw new Error('final_permission_boundary_failed');
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({
  result: evidence.result,
  beforeResourceCount: evidence.beforeResourceCount,
  afterResourceCount: evidence.afterResourceCount,
  addedResources: evidence.addedResources,
  allowedChecks: evidence.allowedChecks,
  negativeCheckCount: evidence.negativeChecks.length,
  oldPermissionResourcesUnchanged: evidence.oldPermissionResourcesUnchanged,
  allPermissionsReadOnly: evidence.allPermissionsReadOnly,
  boundaries: evidence.boundaries,
}, null, 2));
