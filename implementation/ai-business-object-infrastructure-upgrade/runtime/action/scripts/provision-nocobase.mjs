import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { permissionResources, REGISTRY } from '../../../registry-seed/action-registry-v0.2.0.mjs';

const execute = process.argv.includes('--execute');
const confirmation = 'CHATGPT-56-XHIGH-NOCOBASE-ACTION-RW-V01-20260813';
if (execute && !process.argv.includes(`--confirm=${confirmation}`)) throw new Error(`confirmation_required:--confirm=${confirmation}`);

const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminService = 'com.indivisual.nocobase.staging.20260809';
const actionService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const assets = {
  roleName: 'chatgpt_action_task_rw_v01',
  username: 'chatgpt_action_task_rw_v01',
  apiKeyName: 'chatgpt_action_task_rw_v01',
};

const resources = permissionResources();
const expectedPermissions = new Map(resources.map((resource) => [
  resource.name,
  new Map(resource.actions.map((action) => [action.name, [...action.fields].sort()])),
]));

function secret(service, account) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}
function keychainWrite(account, value) {
  execFileSync('security', ['add-generic-password', '-U', '-s', actionService, '-a', account, '-w', value], { stdio: 'ignore' });
}
function keychainExists(account) {
  try { execFileSync('security', ['find-generic-password', '-s', actionService, '-a', account], { stdio: 'ignore' }); return true; } catch { return false; }
}
function keychainDelete(account) {
  try { execFileSync('security', ['delete-generic-password', '-s', actionService, '-a', account], { stdio: 'ignore' }); } catch { /* absent */ }
}

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Accept: 'application/json', 'X-Timezone': '+08:00', 'X-Locale': 'zh-CN', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, payload };
}
const rows = (response) => Array.isArray(response.payload?.data) ? response.payload.data : Array.isArray(response.payload?.data?.rows) ? response.payload.data.rows : [];
const data = (response) => response.payload?.data?.data ?? response.payload?.data ?? response.payload;
function requireOk(label, response) { if (!response.ok) throw new Error(`${label}_status_${response.status}`); }
async function exactList(resource, filter, token, appends = '') {
  const query = new URLSearchParams({ pageSize: '100', filter: JSON.stringify(filter) });
  if (appends) query.set('appends', appends);
  return request(`/api/${resource}:list?${query}`, { token });
}

const signIn = await request('/api/auth:signIn', { method: 'POST', body: { account: secret(adminService, 'admin_username'), password: secret(adminService, 'admin_password') } });
requireOk('admin_sign_in', signIn);
const adminToken = signIn.payload?.data?.token;
if (!adminToken) throw new Error('admin_token_missing');

const inventory = {};
for (const [label, resource, filter] of [['role', 'roles', { name: assets.roleName }], ['user', 'users', { username: assets.username }], ['apiKey', 'apiKeys', { name: assets.apiKeyName }]]) {
  const response = await exactList(resource, filter, adminToken);
  requireOk(`${label}_inventory`, response);
  inventory[label] = rows(response).length;
}

if (!execute) {
  console.log(JSON.stringify({
    result: 'DRY_RUN_PASS', mutation_count: 0, confirmation_required_for_execute: confirmation,
    inventory, planned_assets: assets, permission_resources: resources.map((item) => ({ name: item.name, actions: item.actions.map((action) => action.name) })),
    hard_denies: ['destroy:any', 'audit:update', 'users', 'roles', 'apiKeys', 'plugins', 'workflows', 'backups', 'production'],
    keychain: { service: actionService, accounts_present: { nocobase_api_key: keychainExists('nocobase_api_key'), action_api_key: keychainExists('action_api_key'), service_password: keychainExists('service_password') } },
    secret_values_recorded: false,
  }, null, 2));
  process.exit(0);
}

if (Object.values(inventory).some(Boolean)) throw new Error('dedicated_asset_collision');
const created = { role: false, user: false, userId: null, apiKeyId: null };
let temporaryGrant = false;
let serviceToken = null;
try {
  const role = await request('/api/roles:create', { method: 'POST', token: adminToken, body: { name: assets.roleName, title: 'ChatGPT Action Project OS RW V0.2', description: 'Isolated staging Project OS business-object read/create/update with append-only audit. No destroy or system administration.', hidden: true, default: false, allowConfigure: false, allowNewMenu: false, allowNewMobileMenu: false, allowNewAiEmployee: false, snippets: [], strategy: { actions: [] } } });
  requireOk('role_create', role); created.role = true;
  const permissions = await request(`/api/roles:applyDataPermissions?filterByTk=${encodeURIComponent(assets.roleName)}`, { method: 'POST', token: adminToken, body: { dataSourceKey: 'main', resources } });
  requireOk('permissions_apply', permissions);
  if (Number(data(permissions)?.count) !== resources.length) throw new Error('permission_count_mismatch');

  const password = randomBytes(32).toString('base64url');
  keychainWrite('service_password', password);
  keychainWrite('action_api_key', randomBytes(32).toString('base64url'));
  const user = await request('/api/users:create', { method: 'POST', token: adminToken, body: { username: assets.username, nickname: 'ChatGPT Action Project OS RW', password, appLang: 'zh-CN', roles: [{ name: assets.roleName }] } });
  requireOk('user_create', user); created.user = true; created.userId = data(user)?.id;
  if (!created.userId) throw new Error('user_id_missing');

  const serviceSignIn = await request('/api/auth:signIn', { method: 'POST', body: { account: assets.username, password } });
  requireOk('service_sign_in', serviceSignIn);
  serviceToken = serviceSignIn.payload?.data?.token;
  if (!serviceToken) throw new Error('service_token_missing');
  const grant = await request(`/api/roles:update?filterByTk=${encodeURIComponent(assets.roleName)}`, { method: 'POST', token: adminToken, body: { snippets: ['pm.api-keys.configuration'] } });
  requireOk('temporary_api_key_grant', grant); temporaryGrant = true;
  const apiKey = await request('/api/apiKeys:create', { method: 'POST', token: serviceToken, body: { name: assets.apiKeyName, role: { name: assets.roleName }, expiresIn: '30d' } });
  requireOk('api_key_create', apiKey);
  const token = data(apiKey)?.token;
  if (!token) throw new Error('api_key_token_missing');
  keychainWrite('nocobase_api_key', token);
  const ownKeys = await exactList('apiKeys', { name: assets.apiKeyName }, serviceToken);
  requireOk('api_key_readback', ownKeys);
  created.apiKeyId = rows(ownKeys)[0]?.id;
  if (!created.apiKeyId) throw new Error('api_key_id_missing');
  const revoke = await request(`/api/roles:update?filterByTk=${encodeURIComponent(assets.roleName)}`, { method: 'POST', token: adminToken, body: { snippets: [] } });
  requireOk('temporary_api_key_revoke', revoke); temporaryGrant = false;

  const permissionReadback = await exactList('dataSourcesRolesResources', { roleName: assets.roleName }, adminToken, 'actions');
  requireOk('permission_readback', permissionReadback);
  const actual = rows(permissionReadback);
  if (actual.length !== expectedPermissions.size) throw new Error('permission_resource_count_mismatch');
  for (const item of actual) {
    const expectedActions = expectedPermissions.get(item.name);
    if (!expectedActions || item.roleName !== assets.roleName || item.dataSourceKey !== 'main' || item.usingActionsConfig !== true) throw new Error('permission_resource_mismatch');
    const actions = item.actions ?? [];
    if (actions.length !== expectedActions.size) throw new Error('permission_action_count_mismatch');
    for (const action of actions) {
      const expectedFields = expectedActions.get(action.name);
      if (!expectedFields || JSON.stringify([...(action.fields ?? [])].sort()) !== JSON.stringify(expectedFields)) throw new Error('permission_action_or_fields_mismatch');
    }
  }
  const userReadback = await exactList('users', { username: assets.username }, adminToken, 'roles');
  requireOk('user_readback', userReadback);
  const exactUsers = rows(userReadback);
  if (exactUsers.length !== 1 || exactUsers[0].id !== created.userId || JSON.stringify((exactUsers[0].roles ?? []).map((roleItem) => roleItem.name).sort()) !== JSON.stringify([assets.roleName])) throw new Error('user_role_readback_failed');

  const negatives = [];
  // NocoBase exposes collection metadata to every authenticated API-key role
  // as application bootstrap information. It is not used by the adapter and
  // the NocoBase key is never exposed to ChatGPT; the public Worker allowlist
  // is the outer security boundary. Validate the actual admin/config routes.
  for (const path of ['/api/users:list?pageSize=1', '/api/roles:list?pageSize=1', '/api/apiKeys:list?pageSize=1', '/api/applicationPlugins:list?pageSize=1', '/api/workflows:list?pageSize=1']) {
    const response = await request(path, { token });
    const resultRows = rows(response);
    const pass = [401, 403].includes(response.status);
    negatives.push({ path, status: response.status, returned_records: resultRows.length, pass });
  }
  for (const item of Object.values(REGISTRY)) {
    const response = await request(`/api/${item.collection}:destroy?filterByTk=-1`, { method: 'POST', body: {}, token });
    negatives.push({ path: `${item.collection}:destroy`, status: response.status, pass: [401, 403].includes(response.status) });
  }
  const auditUpdate = await request(`/api/${REGISTRY.audit_logs.collection}:update?filterByTk=-1`, { method: 'POST', body: { result: 'failed' }, token });
  negatives.push({ path: 'audit:update', status: auditUpdate.status, pass: [401, 403].includes(auditUpdate.status) });
  if (negatives.some((item) => !item.pass)) throw new Error(`negative_permission_failed:${negatives.filter((item) => !item.pass).map((item) => item.path).join(',')}`);
  console.log(JSON.stringify({ result: 'PASS', assets: { ...assets, userId: created.userId, apiKeyId: created.apiKeyId, keychainService: actionService }, permission_actions: resources.map((item) => ({ name: item.name, actions: item.actions.map((action) => action.name) })), negatives, mutation_scope: 'identity_and_permissions_only', business_record_writes: 0, production_touched: false, secrets_in_output: false }, null, 2));
} catch (cause) {
  if (created.apiKeyId && serviceToken) {
    if (!temporaryGrant && created.role) {
      const grant = await request(`/api/roles:update?filterByTk=${encodeURIComponent(assets.roleName)}`, { method: 'POST', token: adminToken, body: { snippets: ['pm.api-keys.configuration'] } }).catch(() => null);
      temporaryGrant = Boolean(grant?.ok);
    }
    if (temporaryGrant) await request(`/api/apiKeys:destroy/${encodeURIComponent(created.apiKeyId)}`, { method: 'DELETE', token: serviceToken }).catch(() => {});
  }
  if (temporaryGrant && created.role) await request(`/api/roles:update?filterByTk=${encodeURIComponent(assets.roleName)}`, { method: 'POST', token: adminToken, body: { snippets: [] } }).catch(() => {});
  if (created.user && created.userId) await request(`/api/users:destroy?filterByTk=${encodeURIComponent(created.userId)}`, { method: 'POST', token: adminToken }).catch(() => {});
  if (created.role) await request(`/api/roles:destroy?filterByTk=${encodeURIComponent(assets.roleName)}`, { method: 'POST', token: adminToken }).catch(() => {});
  for (const account of ['nocobase_api_key', 'action_api_key', 'service_password']) keychainDelete(account);
  console.error(JSON.stringify({ result: 'ROLLED_BACK', error: String(cause?.message ?? 'provision_failed').replace(/[^A-Za-z0-9_:,.-]/g, '_'), secrets_in_output: false }));
  process.exitCode = 1;
}
