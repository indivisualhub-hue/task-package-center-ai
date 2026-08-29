import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint = 'https://nocobase-unified-api-write-bridge-u5-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/cnRzc4fUZiRP';
const keychainService = 'com.indivisual.nocobase.chatgpt-write-mcp.u5.20260816';

function keychain(account) {
  return execFileSync('security', ['find-generic-password', '-s', keychainService, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function form(values) {
  return new URLSearchParams(values).toString();
}

async function register(metadata, name) {
  const response = await fetch(metadata.registration_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [callback], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_name: name,
    }),
  });
  assert.equal(response.status, 201);
  return response.json();
}

async function ownerAuthorize(metadata, registration, scope, state) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorizeUrl = new URL(metadata.authorization_endpoint);
  for (const [key, value] of Object.entries({
    response_type: 'code', client_id: registration.client_id, redirect_uri: callback,
    scope, state, code_challenge: challenge, code_challenge_method: 'S256', resource: `${endpoint}/mcp`,
  })) authorizeUrl.searchParams.set(key, value);
  const login = await fetch(authorizeUrl, { redirect: 'manual' });
  assert.equal(login.status, 200);
  const html = await login.text();
  assert.match(html, /中台测试写桥授权/);
  assert.doesNotMatch(html, new RegExp(keychain('mcp_owner_secret')));
  const encodedReturn = html.match(/name="return" value="([A-Za-z0-9_-]+)"/)?.[1];
  assert.ok(encodedReturn);
  const approved = await fetch(`${endpoint}/owner-login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ return: encodedReturn, secret: keychain('mcp_owner_secret') }), redirect: 'manual',
  });
  assert.equal(approved.status, 303);
  const cookie = approved.headers.get('set-cookie')?.split(';')[0];
  assert.match(cookie ?? '', /^__Host-mcp_write_owner=/);
  const authorization = await fetch(new URL(approved.headers.get('location'), endpoint), {
    redirect: 'manual', headers: { cookie },
  });
  return { authorization, verifier };
}

const healthResponse = await fetch(`${endpoint}/healthz`);
assert.equal(healthResponse.status, 200);
const health = await healthResponse.json();
assert.deepEqual({
  service: health.service,
  version: health.version,
  mode: health.mode,
  environment: health.environment,
  operations: health.operations,
  delete: health.delete,
  system_admin: health.system_admin,
}, {
  service: 'middle-platform-unified-api-write-bridge-u5',
  version: '0.2.1',
  mode: 'api_thin_write_bridge',
  environment: 'isolated_staging',
  operations: ['create_project', 'create_synthetic_work', 'update_synthetic_work'],
  delete: false,
  system_admin: false,
});

const root = await fetch(endpoint).then((response) => response.json());
assert.deepEqual(root.operations, ['create_project', 'create_synthetic_work', 'update_synthetic_work']);
assert.deepEqual(root.object_types, ['projects', 'acceptance_dynamic_objects']);
assert.equal(root.delete, false);

const unauthenticated = await fetch(`${endpoint}/mcp`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
});
assert.equal(unauthenticated.status, 401);
assert.match(unauthenticated.headers.get('www-authenticate') ?? '', /resource_metadata=/);

const metadataResponse = await fetch(`${endpoint}/.well-known/oauth-authorization-server`);
assert.equal(metadataResponse.status, 200);
const metadata = await metadataResponse.json();
assert.deepEqual(metadata.scopes_supported.sort(), ['mcp:write', 'offline_access']);

const invalidRegistration = await fetch(metadata.registration_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ redirect_uris: ['https://attacker.example/callback'], client_name: 'attacker' }),
});
assert.equal(invalidRegistration.status, 400);

const readRegistration = await register(metadata, 'U5 remote insufficient scope test');
const readAuthorization = await ownerAuthorize(metadata, readRegistration, 'mcp:read', 'state-read');
assert.equal(readAuthorization.authorization.status, 302);
const readErrorCallback = new URL(readAuthorization.authorization.headers.get('location'));
assert.equal(readErrorCallback.origin + readErrorCallback.pathname, callback);
assert.equal(readErrorCallback.searchParams.get('error'), 'invalid_scope');
assert.equal(readErrorCallback.searchParams.get('state'), 'state-read');

const registration = await register(metadata, 'U5 remote write protocol acceptance');
const { authorization, verifier } = await ownerAuthorize(metadata, registration, 'mcp:write', 'state-write');
assert.equal(authorization.status, 302);
const callbackUrl = new URL(authorization.headers.get('location'));
assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
assert.equal(callbackUrl.searchParams.get('state'), 'state-write');
const tokenResponse = await fetch(metadata.token_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: form({
    grant_type: 'authorization_code', code: callbackUrl.searchParams.get('code'), client_id: registration.client_id,
    redirect_uri: callback, code_verifier: verifier, resource: `${endpoint}/mcp`,
  }),
});
assert.equal(tokenResponse.status, 200);
const tokens = await tokenResponse.json();
assert.equal(tokens.scope, 'mcp:write');
assert.ok(tokens.refresh_token);

const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
  requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
});
const client = new Client({ name: 'u5-write-bridge-remote-acceptance', version: '1.0.0' });
await client.connect(transport);
const tools = await client.listTools();
assert.deepEqual(tools.tools.map((tool) => tool.name), ['create_project', 'create_synthetic_work', 'update_synthetic_work']);
assert.ok(tools.tools.every((tool) => JSON.stringify(tool.annotations) === JSON.stringify({
  readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true,
})));
const invalid = await client.callTool({
  name: 'create_project',
  arguments: {
    operationKey: 'u5.remote.invalid.20260816',
    name: 'MUST NOT CREATE THIS SYNTHETIC TEST PROJECT',
    description: '[U5_SYNTH] invalid local rejection',
  },
});
assert.equal(invalid.isError, true);
assert.equal(invalid.structuredContent.error.code, 'synthetic_project_name_required');
const invalidSyntheticCreate = await client.callTool({
  name: 'create_synthetic_work',
  arguments: {
    operationKey: 'u5.7.remote.invalid.create',
    name: '[U5_SYNTH] invalid work must not reach API',
    details: '[U5_SYNTH][U5-7] invalid prefix test',
    businessNote: '[U5_SYNTH][U5-7] invalid prefix test',
  },
});
assert.equal(invalidSyntheticCreate.isError, true);
assert.equal(invalidSyntheticCreate.structuredContent.error.code, 'synthetic_work_name_required');
const invalidSyntheticUpdate = await client.callTool({
  name: 'update_synthetic_work',
  arguments: {
    recordId: 1,
    operationKey: 'u5.7.remote.invalid.update',
    expectedUpdatedAt: '2026-08-16T00:00:00.000Z',
    status: 'active',
    details: 'NOT SYNTHETIC DETAILS LONG ENOUGH',
    businessNote: '[U5_SYNTH][U5-7] invalid update test',
  },
});
assert.equal(invalidSyntheticUpdate.isError, true);
assert.equal(invalidSyntheticUpdate.structuredContent.error.code, 'synthetic_work_details_required');
await client.close();

const deleteAttempt = await fetch(`${endpoint}/mcp`, {
  method: 'DELETE', headers: { Authorization: `Bearer ${tokens.access_token}` },
});
assert.equal(deleteAttempt.status, 405);

const revokeStatuses = [];
for (const token of [tokens.access_token, tokens.refresh_token]) {
  const response = await fetch(metadata.revocation_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ token, client_id: registration.client_id }),
  });
  revokeStatuses.push(response.status);
}
assert.deepEqual(revokeStatuses, [200, 200]);

console.log(JSON.stringify({
  result: 'PASS',
  endpoint,
  health: { service: health.service, version: health.version, mode: health.mode, environment: health.environment },
  oauth: {
    scopes: metadata.scopes_supported.sort(), ownerAuthenticationRequired: true,
    invalidRedirectRejected: true, readScopeRejected: true, tokenRevocationStatuses: revokeStatuses,
  },
  tools: tools.tools.map((tool) => ({ name: tool.name, annotations: tool.annotations })),
  negatives: {
    unauthenticatedStatus: unauthenticated.status,
    invalidSyntheticInputCode: invalid.structuredContent.error.code,
    invalidSyntheticWorkCreateCode: invalidSyntheticCreate.structuredContent.error.code,
    invalidSyntheticWorkUpdateCode: invalidSyntheticUpdate.structuredContent.error.code,
    deleteStatus: deleteAttempt.status,
  },
  checks: {
    validBusinessWriteCalls: 0,
    invalidInputRejectedBeforeUnifiedApi: true,
    secretsInEvidence: false,
    productionWrites: 0,
  },
}, null, 2));
