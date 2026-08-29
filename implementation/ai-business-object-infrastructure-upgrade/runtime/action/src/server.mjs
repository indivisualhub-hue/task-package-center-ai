import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { FileOperationStore } from './operations.mjs';
import { NocoBaseClient } from './nocobase.mjs';
import { openApi } from './openapi.mjs';
import { ActionService } from './service.mjs';

function send(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  response.end(body);
}

function requestBaseUrl(request, fallback) {
  const forwarded = String(request.headers['x-forwarded-host'] ?? '').split(',')[0].trim();
  const host = forwarded || String(request.headers.host ?? '').trim();
  if (!host) return fallback;
  const protocol = String(request.headers['x-forwarded-proto'] ?? '').split(',')[0].trim()
    || (host.startsWith('127.0.0.1') || host.startsWith('localhost') ? 'http' : 'https');
  return `${protocol}://${host}`;
}

async function jsonBody(request) {
  let text = '';
  for await (const chunk of request) {
    text += chunk;
    if (Buffer.byteLength(text) > 50000) throw Object.assign(new Error('request_too_large'), { code: 'request_too_large', status: 413 });
  }
  try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error('invalid_json'), { code: 'invalid_json', status: 400 }); }
}

export function buildServer({ service, actionApiKey, publicBaseUrl }) {
  if (!actionApiKey) throw new Error('missing_action_api_key');
  return createServer(async (request, response) => {
    try {
      const effectiveBaseUrl = requestBaseUrl(request, publicBaseUrl);
      const url = new URL(request.url, effectiveBaseUrl);
      if (request.method === 'GET' && url.pathname === '/healthz') return send(response, 200, { ok: true, version: '0.1.0', mode: 'task_controlled_rw', delete: false });
      if (request.method === 'GET' && url.pathname === '/openapi.json') return send(response, 200, openApi(effectiveBaseUrl));
      if (request.headers.authorization !== `Bearer ${actionApiKey}`) return send(response, 401, { error: 'unauthorized' });

      let match = url.pathname.match(/^\/v1\/projects\/(\d+)$/);
      if (request.method === 'GET' && match) return send(response, 200, await service.getProject(match[1]));
      match = url.pathname.match(/^\/v1\/tasks\/(\d+)$/);
      if (request.method === 'GET' && match) return send(response, 200, await service.getTask(match[1]));
      if (request.method === 'PATCH' && match) return send(response, 200, await service.updateTask(match[1], await jsonBody(request)));
      match = url.pathname.match(/^\/v1\/audits\/(\d+)$/);
      if (request.method === 'GET' && match) return send(response, 200, await service.getAudit(match[1]));
      if (request.method === 'POST' && url.pathname === '/v1/tasks') return send(response, 200, await service.createTask(await jsonBody(request)));
      if (url.pathname.startsWith('/v1/')) return send(response, 405, { error: 'operation_not_allowed' });
      return send(response, 404, { error: 'not_found' });
    } catch (cause) {
      return send(response, Number(cause?.status) || 500, { error: cause?.code ?? 'internal_error' });
    }
  });
}

export function serviceFromEnvironment(env = process.env) {
  const client = new NocoBaseClient({ baseUrl: env.NOCOBASE_BASE_URL, apiKey: env.NOCOBASE_API_KEY, role: env.NOCOBASE_ROLE });
  const operations = new FileOperationStore(env.OPERATION_STATE_PATH ?? './.data/operations.json');
  return new ActionService(client, operations);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  const publicBaseUrl = process.env.PUBLIC_BASE_URL || `http://127.0.0.1:${port}`;
  const server = buildServer({ service: serviceFromEnvironment(), actionApiKey: process.env.ACTION_API_KEY, publicBaseUrl });
  server.listen(port, '0.0.0.0');
}
