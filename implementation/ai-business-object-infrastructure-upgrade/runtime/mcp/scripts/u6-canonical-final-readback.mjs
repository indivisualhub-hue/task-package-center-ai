import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const objectType = 'acceptance_dynamic_objects';
const recordId = 381490093555714;
const recordName = '[U6_SYNTH][U6-CANONICAL-001] 20260816';
const expected = {
  status: 'done',
  details: '[AUTO_CLEANED][RETAINED_FOR_AUDIT] U6 canonical lifecycle complete',
  business_note: '[U6][ChatGPT final] isolated staging only; done; [AUTO_CLEANED][RETAINED_FOR_AUDIT]',
  updatedAt: '2026-08-17T04:25:56.036Z',
};

const nativeFetch = globalThis.fetch;

async function resilientFetch(input, init) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      return await nativeFetch(input, init);
    } catch (error) {
      const code = error?.cause?.code;
      const beforeTls = /before secure TLS connection was established/.test(String(error?.cause?.message ?? ''));
      if (attempt === 4 || (code !== 'UND_ERR_CONNECT_TIMEOUT' && !beforeTls)) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 150));
    }
  }
  throw new Error('unreachable_fetch_retry_state');
}

function toolJson(result) {
  assert.notEqual(result.isError, true, result.content?.[0]?.text ?? 'MCP tool error');
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

async function revoke(metadata, registration, tokens) {
  const statuses = [];
  for (const token of [tokens.access_token, tokens.refresh_token]) {
    const response = await resilientFetch(metadata.revocation_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, client_id: registration.client_id }),
    });
    statuses.push(response.status);
  }
  return statuses;
}

let client;
let metadata;
let registration;
let tokens;
let primaryError;
let summary;
let revokeStatuses = [];

try {
  const healthResponse = await resilientFetch(`${endpoint}/healthz`);
  assert.equal(healthResponse.status, 200);
  const health = await healthResponse.json();
  assert.equal(health.mode, 'api_thin_adapter');

  const metadataResponse = await resilientFetch(`${endpoint}/.well-known/oauth-authorization-server`);
  assert.equal(metadataResponse.status, 200);
  metadata = await metadataResponse.json();

  const registrationResponse = await resilientFetch(metadata.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [callback],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: 'U6 canonical final readonly reconciliation',
    }),
  });
  assert.equal(registrationResponse.status, 201);
  registration = await registrationResponse.json();

  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(12).toString('base64url');
  const authorizeUrl = new URL(metadata.authorization_endpoint);
  for (const [name, value] of Object.entries({
    response_type: 'code',
    client_id: registration.client_id,
    redirect_uri: callback,
    scope: 'mcp:read offline_access',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${endpoint}/mcp`,
  })) authorizeUrl.searchParams.set(name, value);

  const authorization = await resilientFetch(authorizeUrl, { redirect: 'manual' });
  assert.equal(authorization.status, 302);
  const callbackUrl = new URL(authorization.headers.get('location'));
  assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
  assert.equal(callbackUrl.searchParams.get('state'), state);

  const tokenResponse = await resilientFetch(metadata.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: callbackUrl.searchParams.get('code'),
      client_id: registration.client_id,
      redirect_uri: callback,
      code_verifier: verifier,
      resource: `${endpoint}/mcp`,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  tokens = await tokenResponse.json();
  assert.ok(tokens.access_token);
  assert.ok(tokens.refresh_token);

  const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
    fetch: resilientFetch,
  });
  client = new Client({ name: 'u6-canonical-final-readback', version: '1.0.0' });
  await client.connect(transport);

  const listed = await client.listTools();
  const toolNames = listed.tools.map((tool) => tool.name).sort();
  assert.ok(toolNames.includes('get_business_object_exact'));
  assert.ok(toolNames.includes('query_business_objects'));
  assert.equal(toolNames.some((name) => /^(create|update|delete|destroy)/.test(name)), false);

  const exact = toolJson(await client.callTool({
    name: 'get_business_object_exact',
    arguments: { objectType, recordId },
  }));
  const query = toolJson(await client.callTool({
    name: 'query_business_objects',
    arguments: {
      objectType,
      filtersJson: JSON.stringify({ name: recordName }),
      sort: 'id',
      page: 1,
      pageSize: 20,
    },
  }));
  const record = exact.data.record;
  assert.equal(Number(record.id), recordId);
  assert.equal(record.name, recordName);
  for (const [field, value] of Object.entries(expected)) assert.equal(record[field], value);
  assert.equal(query.data.total, 1);
  assert.equal(Number(query.data.items[0].id), recordId);
  assert.equal(query.data.items[0].status, 'done');

  summary = {
    result: 'PASS',
    environment: 'isolated_staging',
    endpoint,
    health: { version: health.version, mode: health.mode },
    tool_count: toolNames.length,
    write_tools_exposed: false,
    exact: {
      id: record.id,
      name: record.name,
      status: record.status,
      details: record.details,
      business_note: record.business_note,
      updatedAt: record.updatedAt,
    },
    exact_name_total: query.data.total,
    secret_values_recorded: false,
  };
} catch (error) {
  primaryError = error;
} finally {
  if (client) await client.close().catch(() => {});
  if (metadata && registration && tokens) {
    revokeStatuses = await revoke(metadata, registration, tokens).catch(() => []);
  }
}

if (primaryError) throw primaryError;
assert.deepEqual(revokeStatuses, [200, 200]);
console.log(JSON.stringify({ ...summary, revoke_statuses: revokeStatuses }, null, 2));
