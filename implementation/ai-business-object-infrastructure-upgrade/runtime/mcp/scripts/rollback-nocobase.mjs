import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminService = 'com.indivisual.nocobase.staging.20260809';
const assetPath = new URL('../../evidence/u2/rollback-assets-private.json', import.meta.url);
const assets = JSON.parse(readFileSync(assetPath, 'utf8'));
const secret = (service, account) => execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Timezone': '+08:00', 'X-Locale': 'zh-CN', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, ok: response.ok };
}

const signInResponse = await fetch(`${baseUrl}/api/auth:signIn`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Timezone': '+08:00', 'X-Locale': 'zh-CN' },
  body: JSON.stringify({ account: secret(adminService, 'admin_username'), password: secret(adminService, 'admin_password') }),
});
const signIn = await signInResponse.json();
const adminToken = signIn?.data?.token;
if (!adminToken) throw new Error('admin_sign_in_failed');

const results = [];
results.push({ asset: 'user', ...(await request(`/api/users:destroy?filterByTk=${encodeURIComponent(assets.userId)}`, { method: 'POST', token: adminToken })) });
results.push({ asset: 'role', ...(await request(`/api/roles:destroy?filterByTk=${encodeURIComponent(assets.roleName)}`, { method: 'POST', token: adminToken })) });
for (const account of ['nocobase_read_token', 'nocobase_service_password', 'mcp_auth_signing_secret', 'mcp_owner_secret']) {
  try {
    execFileSync('security', ['delete-generic-password', '-s', assets.keychainService, '-a', account], { stdio: 'ignore' });
    results.push({ asset: `keychain:${account}`, status: 'deleted' });
  } catch { results.push({ asset: `keychain:${account}`, status: 'absent' }); }
}
console.log(JSON.stringify({ result: results.every((item) => item.ok !== false) ? 'PASS' : 'PARTIAL', results }, null, 2));
