import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE_NAME = '__Host-mcp_write_owner';
const SESSION_SECONDS = 2 * 60;

function hmac(secret, value) {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function parseCookie(header) {
  return Object.fromEntries(String(header ?? '').split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const index = part.indexOf('=');
    return index < 0 ? [part, ''] : [part.slice(0, index), part.slice(index + 1)];
  }));
}

function ownerToken(secret, returnTo, now = Date.now()) {
  const issuedAt = Math.floor(now / 1000);
  const binding = hmac(secret, `authorize:${returnTo}`);
  const payload = `${issuedAt}.${binding}`;
  return `${payload}.${hmac(secret, payload)}`;
}

function validOwnerToken(secret, token, returnTo, now = Date.now()) {
  const [issuedAtRaw, binding, signature, extra] = String(token ?? '').split('.');
  if (extra || !/^\d{10}$/.test(issuedAtRaw) || !binding || !signature) return false;
  const issuedAt = Number(issuedAtRaw);
  const current = Math.floor(now / 1000);
  if (issuedAt > current + 30 || current - issuedAt > SESSION_SECONDS) return false;
  const payload = `${issuedAtRaw}.${binding}`;
  return safeEqual(binding, hmac(secret, `authorize:${returnTo}`))
    && safeEqual(signature, hmac(secret, payload));
}

function safeReturnTo(value) {
  let url;
  try { url = new URL(String(value), 'https://write-bridge.invalid'); } catch { return null; }
  if (url.origin !== 'https://write-bridge.invalid' || url.pathname !== '/authorize' || url.hash) return null;
  return `${url.pathname}${url.search}`;
}

function page(returnTo, error = '') {
  const encoded = Buffer.from(returnTo, 'utf8').toString('base64url');
  const errorText = error ? '<p role="alert">授权码不正确，请重试。</p>' : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>中台统一业务数据 MCP 授权</title><style>body{font-family:system-ui;margin:3rem auto;max-width:34rem;padding:0 1rem;line-height:1.55}input,button{font:inherit;padding:.75rem;width:100%;box-sizing:border-box;margin:.35rem 0}p[role=alert]{color:#a11}</style></head><body><h1>中台统一业务数据 MCP 授权</h1><p>仅授权 isolated staging 的业务数据读取、创建、更新、删除与回执查询；不含 Production、真实业务数据或 system-admin。</p>${errorText}<form method="post" action="/owner-login"><input type="hidden" name="return" value="${encoded}"><label>一次性所有者口令<input type="password" name="secret" required autocomplete="current-password"></label><button type="submit">授权并继续</button></form></body></html>`;
}

export function installOwnerAuthorization(app, { ownerSecret, now = () => Date.now() }) {
  if (String(ownerSecret).length < 32) throw new Error('owner_secret_too_short');
  app.use('/authorize', (req, res, next) => {
    if (req.method !== 'GET') { next(); return; }
    const returnTo = safeReturnTo(req.originalUrl);
    if (!returnTo) { res.status(400).send('invalid authorization request'); return; }
    const token = parseCookie(req.headers.cookie)[COOKIE_NAME];
    if (validOwnerToken(ownerSecret, token, returnTo, now())) { next(); return; }
    res.status(200).type('html').send(page(returnTo));
  });
  app.post('/owner-login', (req, res) => {
    const encoded = typeof req.body?.return === 'string' ? req.body.return : '';
    let returnTo = null;
    try { returnTo = safeReturnTo(Buffer.from(encoded, 'base64url').toString('utf8')); } catch { /* fail closed below */ }
    if (!returnTo) { res.status(400).send('invalid authorization request'); return; }
    if (!safeEqual(req.body?.secret ?? '', ownerSecret)) {
      res.status(403).type('html').send(page(returnTo, 'invalid'));
      return;
    }
    const token = ownerToken(ownerSecret, returnTo, now());
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`);
    res.redirect(303, returnTo);
  });
}

export const OWNER_AUTH = Object.freeze({ COOKIE_NAME, SESSION_SECONDS, validOwnerToken, safeReturnTo });
