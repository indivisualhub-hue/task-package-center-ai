import { execFileSync } from 'node:child_process';

const confirmation = 'CHATGPT-56-XHIGH-NOCOBASE-ACTION-RW-V01-20260813-ROLLBACK';
const execute = process.argv.includes('--execute');
if (execute && !process.argv.includes(`--confirm=${confirmation}`)) throw new Error(`confirmation_required:--confirm=${confirmation}`);
const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminService = 'com.indivisual.nocobase.staging.20260809';
const actionService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const roleName = 'chatgpt_action_task_rw_v01';
const username = 'chatgpt_action_task_rw_v01';
const apiKeyName = 'chatgpt_action_task_rw_v01';
const secret = (service, account) => execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();
const exists = (account) => { try { execFileSync('security', ['find-generic-password', '-s', actionService, '-a', account], { stdio: 'ignore' }); return true; } catch { return false; } };
async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Timezone': '+08:00', 'X-Locale': 'zh-CN', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ok: response.ok, status: response.status, payload: await response.json().catch(() => null) };
}
const rows = (response) => Array.isArray(response.payload?.data) ? response.payload.data : [];
const signIn = await request('/api/auth:signIn', { method: 'POST', body: { account: secret(adminService, 'admin_username'), password: secret(adminService, 'admin_password') } });
const adminToken = signIn.payload?.data?.token;
if (!adminToken) throw new Error('admin_sign_in_failed');
const query = (value) => encodeURIComponent(JSON.stringify(value));
const users = rows(await request(`/api/users:list?pageSize=2&filter=${query({ username })}`, { token: adminToken }));
const roles = rows(await request(`/api/roles:list?pageSize=2&filter=${query({ name: roleName })}`, { token: adminToken }));
const permissions = rows(await request(`/api/dataSourcesRolesResources:list?pageSize=100&filter=${query({ roleName })}&appends[]=actions`, { token: adminToken }));
if (!execute) {
  console.log(JSON.stringify({ result: 'DRY_RUN_PASS', mutation_count: 0, confirmation_required_for_execute: confirmation, inventory: { user_ids: users.map((item) => item.id), roles: roles.map((item) => item.name), permission_resources: permissions.map((item) => item.name), api_key_owner_visible_name: apiKeyName, keychain_accounts: Object.fromEntries(['nocobase_api_key', 'action_api_key', 'service_password'].map((account) => [account, exists(account)])) }, planned_order: ['revoke exact owner-visible API key', 'delete dedicated user', 'delete dedicated role', 'delete dedicated Keychain entries'], business_records_retained_for_audit: true }, null, 2));
  process.exit(0);
}
const results = [];
if (users[0]?.id && exists('service_password')) {
  await request(`/api/roles:update?filterByTk=${encodeURIComponent(roleName)}`, { method: 'POST', token: adminToken, body: { snippets: ['!ui.*', 'pm.api-keys.configuration'] } });
  const serviceSignIn = await request('/api/auth:signIn', { method: 'POST', body: { account: username, password: secret(actionService, 'service_password') } });
  const ownerToken = serviceSignIn.payload?.data?.token;
  if (ownerToken) {
    const keys = rows(await request(`/api/apiKeys:list?pageSize=5&filter=${query({ name: apiKeyName })}`, { token: ownerToken }));
    for (const key of keys) results.push({ asset: 'api_key', id: key.id, ...(await request(`/api/apiKeys:destroy/${key.id}`, { method: 'DELETE', token: ownerToken })) });
  }
}
if (users[0]?.id) results.push({ asset: 'user', id: users[0].id, ...(await request(`/api/users:destroy?filterByTk=${users[0].id}`, { method: 'POST', token: adminToken })) });
if (roles[0]) results.push({ asset: 'role', name: roleName, ...(await request(`/api/roles:destroy?filterByTk=${encodeURIComponent(roleName)}`, { method: 'POST', token: adminToken })) });
for (const account of ['nocobase_api_key', 'action_api_key', 'service_password']) {
  try { execFileSync('security', ['delete-generic-password', '-s', actionService, '-a', account], { stdio: 'ignore' }); results.push({ asset: `keychain:${account}`, status: 'deleted' }); }
  catch { results.push({ asset: `keychain:${account}`, status: 'absent' }); }
}
console.log(JSON.stringify({ result: results.every((item) => item.ok !== false) ? 'PASS' : 'PARTIAL', results, business_records_retained_for_audit: true }, null, 2));
