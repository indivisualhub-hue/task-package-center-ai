import { execFileSync } from 'node:child_process';

const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminService = 'com.indivisual.nocobase.staging.20260809';
const actionService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const roleName = 'chatgpt_action_task_rw_v01';
const routeFields = ['id', 'parentId', 'type', 'title', 'schemaUid', 'hidden', 'hideInMenu', 'sort'];

const secret = (service, account) => execFileSync(
  'security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' },
).trim();

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Timezone': '+08:00',
      'X-Locale': 'zh-CN',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  return { ok: response.ok, status: response.status, payload };
}

const rows = (response) => Array.isArray(response.payload?.data)
  ? response.payload.data
  : Array.isArray(response.payload?.data?.rows) ? response.payload.data.rows : [];
const data = (response) => response.payload?.data?.data ?? response.payload?.data ?? response.payload;
const requireOk = (label, response) => { if (!response.ok) throw new Error(`${label}_status_${response.status}`); };

function resourceInput(row) {
  return {
    name: row.name,
    usingActionsConfig: row.usingActionsConfig === true,
    actions: (row.actions ?? []).map((action) => ({
      name: action.name,
      fields: [...(action.fields ?? [])],
      ...(action.scopeId === undefined || action.scopeId === null ? {} : { scopeId: action.scopeId }),
    })),
  };
}

const actionSignature = (resource) => (resource.actions ?? []).map((action) => (
  `${action.name}:${[...(action.fields ?? [])].sort().join(',')}:${action.scopeId ?? ''}`
)).sort();

const signIn = await request('/api/auth:signIn', {
  method: 'POST',
  body: {
    account: secret(adminService, 'admin_username'),
    password: secret(adminService, 'admin_password'),
  },
});
requireOk('admin_sign_in', signIn);
const adminToken = signIn.payload?.data?.token;
if (!adminToken) throw new Error('admin_token_missing');

const roleResponse = await request(`/api/roles:list?pageSize=10&filter=${encodeURIComponent(JSON.stringify({ name: roleName }))}`, { token: adminToken });
requireOk('role_read', roleResponse);
const role = rows(roleResponse)[0];
if (!role || rows(roleResponse).length !== 1) throw new Error('role_not_exact');
if (role.allowConfigure !== false || (role.snippets ?? []).length !== 0) throw new Error('role_ui_boundary_not_minimal');

async function readResources() {
  const response = await request(`/api/dataSourcesRolesResources:list?pageSize=200&appends=actions&filter=${encodeURIComponent(JSON.stringify({ roleName }))}`, { token: adminToken });
  requireOk('permissions_readback', response);
  return rows(response).map(resourceInput).sort((left, right) => left.name.localeCompare(right.name));
}

async function apply(resources, label) {
  const response = await request(`/api/roles:applyDataPermissions?filterByTk=${encodeURIComponent(roleName)}`, {
    method: 'POST',
    token: adminToken,
    body: { dataSourceKey: 'main', resources },
  });
  requireOk(label, response);
  if (Number(data(response)?.count) !== resources.length) throw new Error(`${label}_count_mismatch`);
}

const before = await readResources();
const existing = before.find((resource) => resource.name === 'desktopRoutes');
const desiredRoute = {
  name: 'desktopRoutes',
  usingActionsConfig: true,
  actions: [{ name: 'list', fields: routeFields }],
};
if (existing && JSON.stringify(actionSignature(existing)) !== JSON.stringify(actionSignature(desiredRoute))) {
  throw new Error('desktop_routes_permission_conflict');
}

let changed = false;
try {
  if (!existing) {
    await apply([...before, desiredRoute], 'permissions_apply');
    changed = true;
  }
  const after = await readResources();
  if (after.length !== before.length + (existing ? 0 : 1)) throw new Error('permission_resource_count_mismatch');
  for (const previous of before) {
    const current = after.find((resource) => resource.name === previous.name);
    if (!current || JSON.stringify(actionSignature(current)) !== JSON.stringify(actionSignature(previous))) {
      throw new Error(`existing_permission_changed:${previous.name}`);
    }
  }
  const route = after.find((resource) => resource.name === 'desktopRoutes');
  if (!route || JSON.stringify(actionSignature(route)) !== JSON.stringify(actionSignature(desiredRoute))) {
    throw new Error('desktop_routes_permission_not_exact');
  }

  const actionToken = secret(actionService, 'nocobase_api_key');
  const filter = encodeURIComponent(JSON.stringify({ schemaUid: { $in: ['ztv1page001', 'ztv1grid001'] } }));
  const fields = encodeURIComponent(routeFields.join(','));
  const allowed = await request(`/api/desktopRoutes:list?page=1&pageSize=20&sort=sort&filter=${filter}&fields=${fields}`, { token: actionToken });
  requireOk('desktop_routes_allowed_read', allowed);
  const updateDenied = await request('/api/desktopRoutes:update?filterByTk=-1', { method: 'POST', token: actionToken, body: { title: 'must-not-write' } });
  const destroyDenied = await request('/api/desktopRoutes:destroy?filterByTk=-1', { method: 'POST', token: actionToken, body: {} });
  if (![401, 403].includes(updateDenied.status) || ![401, 403].includes(destroyDenied.status)) throw new Error('desktop_routes_write_not_denied');

  console.log(JSON.stringify({
    result: 'PASS',
    environment: 'isolated_staging',
    role: roleName,
    changed,
    beforeResourceCount: before.length,
    afterResourceCount: after.length,
    desktopRoutes: { actions: ['list'], fields: routeFields, allowedStatus: allowed.status },
    negativeStatuses: { update: updateDenied.status, destroy: destroyDenied.status },
    allowConfigure: false,
    snippets: [],
    businessRecordWrites: 0,
    productionWrites: 0,
    secretValuesRecorded: false,
  }, null, 2));
} catch (error) {
  if (changed) {
    try { await apply(before, 'automatic_permission_rollback'); } catch { /* preserve original failure */ }
  }
  throw error;
}
