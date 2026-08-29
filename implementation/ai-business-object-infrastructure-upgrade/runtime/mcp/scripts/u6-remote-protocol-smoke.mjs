import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const readonlyEndpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const writeEndpoint = 'https://nocobase-unified-api-write-bridge-u5-staging.up.railway.app';
const readonlyCallback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const writeCallback = 'https://chatgpt.com/connector/oauth/cnRzc4fUZiRP';
const writeKeychainService = 'com.indivisual.nocobase.chatgpt-write-mcp.u5.20260816';
const nativeFetch = globalThis.fetch;

// The local HTTPS proxy occasionally drops a socket before TLS is established.
// Such a failure proves the request was never delivered, so this narrow retry
// does not duplicate OAuth mutations. Failures after TLS are never retried.
async function fetch(input, init) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      return await nativeFetch(input, init);
    } catch (error) {
      const code = error?.cause?.code;
      const beforeTls = /before secure TLS connection was established/.test(String(error?.cause?.message ?? ''));
      if (attempt === 5 || (code !== 'UND_ERR_CONNECT_TIMEOUT' && !beforeTls)) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 150));
    }
  }
  throw new Error('unreachable_fetch_retry_state');
}

function form(values) {
  return new URLSearchParams(values).toString();
}

function ownerSecret() {
  return execFileSync('security', [
    'find-generic-password', '-s', writeKeychainService, '-a', 'mcp_owner_secret', '-w',
  ], { encoding: 'utf8' }).trim();
}

async function metadata(endpoint) {
  const response = await fetch(`${endpoint}/.well-known/oauth-authorization-server`);
  assert.equal(response.status, 200);
  return { response, value: await response.json() };
}

async function register(value, callback, name) {
  const response = await fetch(value.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [callback],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: name,
    }),
  });
  assert.equal(response.status, 201);
  return response.json();
}

function authorizeUrl(value, endpoint, registration, callback, scope, state, verifier) {
  const url = new URL(value.authorization_endpoint);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  for (const [key, item] of Object.entries({
    response_type: 'code',
    client_id: registration.client_id,
    redirect_uri: callback,
    scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${endpoint}/mcp`,
  })) url.searchParams.set(key, item);
  return url;
}

async function exchange(value, endpoint, registration, callback, redirect, verifier) {
  const callbackUrl = new URL(redirect);
  assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
  const response = await fetch(value.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
      grant_type: 'authorization_code',
      code: callbackUrl.searchParams.get('code'),
      client_id: registration.client_id,
      redirect_uri: callback,
      code_verifier: verifier,
      resource: `${endpoint}/mcp`,
    }),
  });
  assert.equal(response.status, 200);
  const tokens = await response.json();
  assert.ok(tokens.access_token);
  assert.ok(tokens.refresh_token);
  return tokens;
}

async function authorizeReadonly(value, registration) {
  const verifier = randomBytes(32).toString('base64url');
  const response = await fetch(authorizeUrl(
    value, readonlyEndpoint, registration, readonlyCallback, 'mcp:read offline_access', 'u6-read-smoke', verifier,
  ), { redirect: 'manual' });
  assert.equal(response.status, 302);
  return exchange(value, readonlyEndpoint, registration, readonlyCallback, response.headers.get('location'), verifier);
}

async function authorizeWrite(value, registration) {
  const verifier = randomBytes(32).toString('base64url');
  const login = await fetch(authorizeUrl(
    value, writeEndpoint, registration, writeCallback, 'mcp:write offline_access', 'u6-write-smoke', verifier,
  ), { redirect: 'manual' });
  assert.equal(login.status, 200);
  const html = await login.text();
  assert.match(html, /中台测试写桥授权/);
  assert.doesNotMatch(html, new RegExp(ownerSecret()));
  const encodedReturn = html.match(/name="return" value="([A-Za-z0-9_-]+)"/)?.[1];
  assert.ok(encodedReturn);
  const approved = await fetch(`${writeEndpoint}/owner-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ return: encodedReturn, secret: ownerSecret() }),
    redirect: 'manual',
  });
  assert.equal(approved.status, 303);
  const cookie = approved.headers.get('set-cookie')?.split(';')[0];
  assert.match(cookie ?? '', /^__Host-mcp_write_owner=/);
  const authorization = await fetch(new URL(approved.headers.get('location'), writeEndpoint), {
    redirect: 'manual',
    headers: { cookie },
  });
  assert.equal(authorization.status, 302);
  return exchange(value, writeEndpoint, registration, writeCallback, authorization.headers.get('location'), verifier);
}

async function connect(endpoint, accessToken, name) {
  const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    fetch,
  });
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(transport);
  return client;
}

async function revoke(value, registration, tokens) {
  const statuses = [];
  for (const token of [tokens.access_token, tokens.refresh_token]) {
    const response = await fetch(value.revocation_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ token, client_id: registration.client_id }),
    });
    statuses.push(response.status);
  }
  assert.deepEqual(statuses, [200, 200]);
  return statuses;
}

const [readonlyHealthResponse, writeHealthResponse] = await Promise.all([
  fetch(`${readonlyEndpoint}/healthz`),
  fetch(`${writeEndpoint}/healthz`),
]);
assert.equal(readonlyHealthResponse.status, 200);
assert.equal(writeHealthResponse.status, 200);
const readonlyHealth = await readonlyHealthResponse.json();
const writeHealth = await writeHealthResponse.json();
assert.deepEqual(
  { version: readonlyHealth.version, mode: readonlyHealth.mode },
  { version: '0.4.2', mode: 'api_thin_adapter' },
);
assert.deepEqual({
  version: writeHealth.version,
  mode: writeHealth.mode,
  environment: writeHealth.environment,
  operations: writeHealth.operations,
  capability_source: writeHealth.capability_source,
  delete: writeHealth.delete,
  system_admin: writeHealth.system_admin,
}, {
  version: '0.3.0',
  mode: 'api_thin_write_bridge',
  environment: 'isolated_staging',
  operations: ['get_write_contract', 'create_business_object', 'update_business_object', 'get_write_receipt'],
  capability_source: 'unified_api_manifest',
  delete: false,
  system_admin: false,
});

for (const endpoint of [readonlyEndpoint, writeEndpoint]) {
  const response = await fetch(`${endpoint}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  assert.equal(response.status, 401);
}

const [{ value: readonlyMetadata }, { value: writeMetadata }] = await Promise.all([
  metadata(readonlyEndpoint),
  metadata(writeEndpoint),
]);
assert.deepEqual(readonlyMetadata.scopes_supported.sort(), ['mcp:read', 'offline_access']);
assert.deepEqual(writeMetadata.scopes_supported.sort(), ['mcp:write', 'offline_access']);

const invalidWriteRegistration = await fetch(writeMetadata.registration_endpoint, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ redirect_uris: ['https://attacker.example/callback'], client_name: 'u6-invalid' }),
});
assert.equal(invalidWriteRegistration.status, 400);

const readonlyRegistration = await register(readonlyMetadata, readonlyCallback, 'U6 readonly protocol smoke');
const writeRegistration = await register(writeMetadata, writeCallback, 'U6 write protocol smoke');
const readonlyTokens = await authorizeReadonly(readonlyMetadata, readonlyRegistration);
const writeTokens = await authorizeWrite(writeMetadata, writeRegistration);

const readonlyClient = await connect(readonlyEndpoint, readonlyTokens.access_token, 'u6-readonly-smoke');
const writeClient = await connect(writeEndpoint, writeTokens.access_token, 'u6-write-smoke');
const readonlyTools = await readonlyClient.listTools();
const writeTools = await writeClient.listTools();
const manifestResult = await readonlyClient.callTool({ name: 'get_business_object_manifest', arguments: {} });
const contractResult = await writeClient.callTool({ name: 'get_write_contract', arguments: {} });
assert.equal(manifestResult.isError, undefined);
assert.equal(contractResult.isError, undefined);
const manifestEnvelope = manifestResult.structuredContent ?? JSON.parse(manifestResult.content[0].text);
const contractEnvelope = contractResult.structuredContent ?? JSON.parse(contractResult.content[0].text);
const manifest = manifestEnvelope.data ?? manifestEnvelope;
const contract = contractEnvelope.data ?? contractEnvelope;
assert.equal(manifest.registry_version, 'bo-registry-sha256-ebcdb647e6b7b48ed05891b0');
assert.equal(manifest.object_count, 27);
assert.equal(contract.registry_version, manifest.registry_version);
assert.equal(contract.object_count, manifest.object_count);
assert.deepEqual(writeTools.tools.map((tool) => tool.name), [
  'get_write_contract', 'create_business_object', 'update_business_object', 'get_write_receipt',
]);
assert.equal(writeTools.tools.some((tool) => /synthetic|project/.test(tool.name)), false);
assert.equal(writeTools.tools.filter((tool) => tool.annotations?.readOnlyHint === false).length, 2);
await readonlyClient.close();
await writeClient.close();

const [readonlyRevokeStatuses, writeRevokeStatuses] = await Promise.all([
  revoke(readonlyMetadata, readonlyRegistration, readonlyTokens),
  revoke(writeMetadata, writeRegistration, writeTokens),
]);

console.log(JSON.stringify({
  result: 'PASS',
  readonly: {
    version: readonlyHealth.version,
    mode: readonlyHealth.mode,
    tool_count: readonlyTools.tools.length,
    tool_names: readonlyTools.tools.map((tool) => tool.name),
    registry_version: manifest.registry_version,
    object_count: manifest.object_count,
    oauth_scopes: readonlyMetadata.scopes_supported.sort(),
    revoke_statuses: readonlyRevokeStatuses,
  },
  write_bridge: {
    version: writeHealth.version,
    mode: writeHealth.mode,
    environment: writeHealth.environment,
    capability_source: writeHealth.capability_source,
    tool_names: writeTools.tools.map((tool) => tool.name),
    oauth_scopes: writeMetadata.scopes_supported.sort(),
    owner_authentication_required: true,
    invalid_redirect_status: invalidWriteRegistration.status,
    revoke_statuses: writeRevokeStatuses,
  },
  checks: {
    business_write_calls: 0,
    action_deployments: 0,
    production_touched: false,
    secret_values_recorded: false,
  },
}, null, 2));
