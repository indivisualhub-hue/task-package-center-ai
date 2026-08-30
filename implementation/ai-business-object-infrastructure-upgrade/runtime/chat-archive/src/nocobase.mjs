import { execFileSync } from 'node:child_process';

export const BASE_URL = process.env.NOCOBASE_BASE_URL || 'https://nocobase-app-production.up.railway.app';
export const ADMIN_SERVICE = process.env.NOCOBASE_ADMIN_KEYCHAIN_SERVICE || 'com.indivisual.nocobase.production.20260830';
export const DATA_ENVIRONMENT = process.env.MIDDLE_PLATFORM_DATA_ENVIRONMENT || 'production';

function secret(account) {
  return execFileSync('security', ['find-generic-password', '-s', ADMIN_SERVICE, '-a', account, '-w'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

export async function request(path, { method = 'GET', body, token, allowError = false } = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Timezone': '+09:00',
      'X-Locale': 'zh-CN',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const raw = await response.text();
  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = {}; }
  if (!response.ok && !allowError) {
    const message = String(payload?.errors?.[0]?.message ?? payload?.message ?? 'request_failed')
      .replace(/[^A-Za-z0-9_:. -]/g, '_').slice(0, 180);
    throw new Error(`${path}:${response.status}:${message}`);
  }
  return { ok: response.ok, status: response.status, payload };
}

export async function adminToken() {
  const response = await request('/api/auth:signIn', {
    method: 'POST',
    body: { account: secret('admin_username'), password: secret('admin_password') },
  });
  const token = response.payload?.data?.token;
  if (!token) throw new Error('admin_token_missing');
  return token;
}

export function payloadRows(payload) {
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.rows)) return payload.data.rows;
  if (Array.isArray(payload?.rows)) return payload.rows;
  return [];
}

export function payloadData(payload) {
  return payload?.data?.data ?? payload?.data ?? payload;
}

export async function listAll(token, collection, fields, { sort, filter, pageSize = 200 } = {}) {
  const result = [];
  for (let page = 1; ; page += 1) {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), fields: fields.join(',') });
    if (sort) params.set('sort', Array.isArray(sort) ? sort.join(',') : sort);
    if (filter) params.set('filter', JSON.stringify(filter));
    const response = await request(`/api/${collection}:list?${params}`, { token });
    const pageRows = payloadRows(response.payload);
    result.push(...pageRows);
    if (pageRows.length < pageSize) return result;
  }
}
