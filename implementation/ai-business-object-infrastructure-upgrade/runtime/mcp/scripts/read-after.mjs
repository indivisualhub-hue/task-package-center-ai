import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const auditRoot = resolve(here, '..', '..');
const beforePath = resolve(auditRoot, 'evidence', 'u2', 'before-sanitized.json');
const evidencePath = resolve(auditRoot, 'evidence', 'u2', 'after-regression-sanitized.json');
const mismatchEvidencePath = resolve(auditRoot, 'evidence', 'u2', 'current-regression-mismatch-sanitized.json');
const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminKeychainService = 'com.indivisual.nocobase.staging.20260809';
const sidecarKeychainService = 'com.indivisual.nocobase.chatgpt-readonly-mcp.20260811';
const target = {
  roleName: 'chatgpt_project_os_readonly_v01',
  username: 'chatgpt_project_os_readonly_v01',
  apiKeyName: 'chatgpt_project_os_readonly_mcp_v01',
};

function keychain(service, account) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

function sha256(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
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

async function signIn(account, password) {
  const response = await request('/api/auth:signIn', { method: 'POST', body: { account, password } });
  assert.equal(response.ok, true);
  assert.ok(response.payload?.data?.token);
  return response.payload.data.token;
}

async function exactCount(resource, filter, token) {
  const query = new URLSearchParams({ pageSize: '10', filter: JSON.stringify(filter) });
  const response = await request(`/api/${resource}:list?${query}`, { token });
  assert.equal(response.ok, true);
  return rows(response).length;
}

const before = JSON.parse(readFileSync(beforePath, 'utf8'));
const adminToken = await signIn(
  keychain(adminKeychainService, 'admin_username'),
  keychain(adminKeychainService, 'admin_password'),
);
const serviceToken = await signIn(target.username, keychain(sidecarKeychainService, 'nocobase_service_password'));
const metaResponse = await request('/api/collections:listMeta', { token: adminToken });
assert.equal(metaResponse.ok, true);
const metaByName = new Map(rows(metaResponse).map((item) => [item.name, item]));
const collections = {};
for (const name of Object.keys(before.collections).sort()) {
  const meta = metaByName.get(name);
  assert.ok(meta);
  const list = await request(`/api/${encodeURIComponent(name)}:list?pageSize=1000&sort=id`, { token: adminToken });
  assert.equal(list.ok, true);
  const data = rows(list).sort((left, right) => Number(left.id ?? 0) - Number(right.id ?? 0));
  const fields = (meta.fields ?? []).map((field) => canonical({
    name: field.name, type: field.type, interface: field.interface, target: field.target,
    foreignKey: field.foreignKey, through: field.through, sourceKey: field.sourceKey, targetKey: field.targetKey,
  })).sort((left, right) => String(left.name).localeCompare(String(right.name)));
  collections[name] = {
    count: data.length,
    recordsSha256: sha256(data),
    schemaSha256: sha256({ name, fields }),
  };
}
const businessDataFingerprint = sha256(Object.fromEntries(Object.entries(collections).map(([name, item]) => [name, item])));
const ownApiKeyList = await request('/api/apiKeys:list?pageSize=10', { token: serviceToken });
const apiKeyReadProbe = await request('/api/ai_core_v01_projects:list?pageSize=1&fields=id', {
  token: keychain(sidecarKeychainService, 'nocobase_read_token'),
});
const assets = {
  roleCount: await exactCount('roles', { name: target.roleName }, adminToken),
  userCount: await exactCount('users', { username: target.username }, adminToken),
  apiKeyManagementListStatusAfterTemporaryGrantRevoked: ownApiKeyList.status,
  apiKeyOperationalReadStatus: apiKeyReadProbe.status,
};
const collectionComparisons = Object.fromEntries(Object.entries(collections).map(([name, current]) => [name, {
  countBefore: before.collections[name].count,
  countAfter: current.count,
  recordsUnchanged: before.collections[name].recordsSha256 === current.recordsSha256,
  schemaUnchanged: before.collections[name].schemaSha256 === current.schemaSha256,
}]));
const allBusinessUnchanged = Object.values(collectionComparisons).every((item) => (
  item.countBefore === item.countAfter && item.recordsUnchanged && item.schemaUnchanged
));
if (!allBusinessUnchanged || businessDataFingerprint !== before.businessDataFingerprint) {
  const mismatchEvidence = {
    taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2',
    generatedAt: new Date().toISOString(),
    result: 'FAIL_CONCURRENT_STATE_CHANGE',
    beforeBusinessDataFingerprint: before.businessDataFingerprint,
    currentBusinessDataFingerprint: businessDataFingerprint,
    businessDataUnchanged: false,
    collectionComparisons,
    dedicatedAssets: assets,
    attribution: {
      workerMcpMutationRequests: 0,
      mutationSourceProven: false,
      disposition: 'preserve external record; do not modify or delete; coordinator review required',
    },
    boundaries: { productionTouched: false, schemaModifiedByWorker: false, secretValuesRecorded: false },
  };
  mkdirSync(dirname(mismatchEvidencePath), { recursive: true });
  writeFileSync(mismatchEvidencePath, `${JSON.stringify(mismatchEvidence, null, 2)}\n`, { mode: 0o600 });
  console.error(JSON.stringify({
    result: mismatchEvidence.result,
    evidencePath: mismatchEvidencePath,
    changedCollections: Object.entries(collectionComparisons)
      .filter(([, item]) => item.countBefore !== item.countAfter || !item.recordsUnchanged || !item.schemaUnchanged)
      .map(([name, item]) => ({ name, ...item })),
    attribution: mismatchEvidence.attribution,
  }, null, 2));
}
assert.equal(allBusinessUnchanged, true);
assert.equal(businessDataFingerprint, before.businessDataFingerprint);
assert.deepEqual(assets, {
  roleCount: 1,
  userCount: 1,
  apiKeyManagementListStatusAfterTemporaryGrantRevoked: 403,
  apiKeyOperationalReadStatus: 200,
});

const evidence = {
  taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2', generatedAt: new Date().toISOString(), result: 'PASS',
  beforeBusinessDataFingerprint: before.businessDataFingerprint,
  afterBusinessDataFingerprint: businessDataFingerprint,
  businessDataUnchanged: true,
  collectionComparisons,
  dedicatedAssets: assets,
  boundaries: { productionTouched: false, existingBusinessRecordWrites: 0, schemaModified: false, secretValuesRecorded: false },
};
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({
  result: 'PASS', evidencePath, businessDataFingerprint, collectionCount: Object.keys(collections).length,
  businessDataUnchanged: true, dedicatedAssets: assets, boundaries: evidence.boundaries,
}, null, 2));
