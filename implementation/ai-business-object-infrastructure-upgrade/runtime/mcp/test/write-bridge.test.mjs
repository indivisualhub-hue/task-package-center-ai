import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createWriteBridgeRuntime, loadWriteBridgeConfig, MCP_BODY_MAX_BYTES } from '../src/write-server.mjs';
import { UnifiedWriteApiClient } from '../src/write-api-client.mjs';
import { WriteBridgeService, WRITE_BRIDGE_POLICY } from '../src/write-service.mjs';
import { ProjectOsOAuthProvider } from '../src/oauth.mjs';
import { WRITE_BRIDGE_VERSION, WRITE_TOOL_NAMES } from '../src/write-mcp.mjs';
import { READ_TOOL_NAMES } from '../src/mcp.mjs';
import { freePort } from './helpers.mjs';

const generatedAt = '2026-08-16T00:00:00.000Z';
const updatedAt = ['2026-08-16T00:00:00.000Z', '2026-08-16T00:01:00.000Z'];

function form(values) {
  return new URLSearchParams(values).toString();
}

function jsonAtUtf8Bytes(seed, target, character = 'x') {
  const unitBytes = Buffer.byteLength(character, 'utf8');
  const base = { ...seed, padding: '' };
  const baseBytes = Buffer.byteLength(JSON.stringify(base), 'utf8');
  assert.ok(target >= baseBytes);
  const repeats = Math.floor((target - baseBytes) / unitBytes);
  const padded = { ...seed, padding: character.repeat(repeats) };
  const remainder = target - Buffer.byteLength(JSON.stringify(padded), 'utf8');
  assert.ok(remainder >= 0);
  const text = JSON.stringify({ ...seed, padding: `${padded.padding}${'x'.repeat(remainder)}` });
  assert.equal(Buffer.byteLength(text, 'utf8'), target);
  return text;
}

function envelope(data, requestId = 'api-write-test-request') {
  return {
    api_version: 'v2',
    service_version: '0.5.0',
    registry_version: 'bo-registry-test',
    request_id: requestId,
    generated_at: generatedAt,
    data,
  };
}

function writeEnvelope({ operationKey, objectType, values, replayed = false, update = false, deleted = false }) {
  return envelope({
    verified: true,
    relation_verified: true,
    replayed,
    operation: deleted ? 'delete' : update ? 'update' : 'create',
    object_type: objectType,
    ...(deleted ? { deleted: true, before: { id: 101, ...values, updatedAt: updatedAt[0] } } : { record: { id: 101, ...values, updatedAt: updatedAt[update ? 1 : 0] } }),
    audit: { id: update ? 202 : 102, operation_key: operationKey, result: 'success' },
    receipt: {
      operation_key: operationKey,
      status: 'committed',
      record_id: '101',
      audit_id: update ? 202 : 102,
      retryable: false,
    },
  });
}

function errorEnvelope(code, status) {
  return {
    error: {
      code,
      message: code.replace(/_/g, ' '),
      http_status: status,
      retryable: false,
      request_id: 'api-write-error',
    },
  };
}

async function ownerAuthorize({ base, metadata, registration, ownerSecret, callbackUri }) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorizeUrl = new URL(metadata.authorization_endpoint);
  for (const [key, value] of Object.entries({
    response_type: 'code',
    client_id: registration.client_id,
    redirect_uri: callbackUri,
    scope: 'mcp:write',
    state: 'state-write',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${base}/mcp`,
  })) authorizeUrl.searchParams.set(key, value);
  const loginPage = await fetch(authorizeUrl, { redirect: 'manual' });
  assert.equal(loginPage.status, 200);
  const loginHtml = await loginPage.text();
  assert.match(loginHtml, /中台统一业务数据 MCP 授权/);
  assert.match(loginHtml, /业务数据读取、创建、更新、删除与回执查询/);
  assert.match(loginHtml, /不含 Production、真实业务数据或 system-admin/);
  assert.doesNotMatch(loginHtml, new RegExp(ownerSecret));
  const encodedReturn = loginHtml.match(/name="return" value="([A-Za-z0-9_-]+)"/)?.[1];
  assert.ok(encodedReturn);
  const ownerLogin = await fetch(`${base}/owner-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ return: encodedReturn, secret: ownerSecret }),
    redirect: 'manual',
  });
  assert.equal(ownerLogin.status, 303);
  const cookie = ownerLogin.headers.get('set-cookie')?.split(';')[0];
  const authorization = await fetch(new URL(ownerLogin.headers.get('location'), base), {
    redirect: 'manual', headers: { cookie },
  });
  const callback = new URL(authorization.headers.get('location'));
  const tokenResponse = await fetch(metadata.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
      grant_type: 'authorization_code', code: callback.searchParams.get('code'), client_id: registration.client_id,
      redirect_uri: callbackUri, code_verifier: verifier, resource: `${base}/mcp`,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  return tokenResponse.json();
}

test('user-side unified MCP preserves reads and exposes manifest-driven writes', async () => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const callbackUri = `${base}/callback`;
  const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-write-mcp-'));
  const ownerSecret = randomBytes(32).toString('base64url');
  const apiSecret = randomBytes(32).toString('base64url');
  const config = loadWriteBridgeConfig({
    NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), PUBLIC_BASE_URL: base,
    UNIFIED_API_BASE_URL: 'https://api.example.test', UNIFIED_API_WRITE_KEY: apiSecret,
    MCP_AUTH_SIGNING_SECRET: randomBytes(32).toString('base64url'), MCP_OWNER_SECRET: ownerSecret,
    MCP_AUTH_STATE_PATH: join(stateRoot, 'oauth-state.json'), MCP_TRUSTED_REDIRECT_URIS: callbackUri,
  });
  assert.equal(config.allowCodexLoopbackCallbacks, false);
  const upstream = [];
  const operations = new Map();
  const fetchImpl = async (url, init) => {
    const pathname = new URL(url).pathname;
    const method = init.method;
    const body = init.body ? JSON.parse(init.body) : null;
    upstream.push({ pathname, method, body, authorization: new Headers(init.headers).get('authorization') });
    assert.equal(upstream.at(-1).authorization, `Bearer ${apiSecret}`);
    if (method === 'GET' && pathname === '/v2/data/manifest') {
      return new Response(JSON.stringify(envelope({
        registry_version: 'bo-registry-test', generated_at: generatedAt, object_count: 27,
        delete: true, system_admin: false,
        objects: {
          acceptance_dynamic_objects: {
          create_allowed: true, update_allowed: true, delete_allowed: true,
            idempotent_create_supported: true, create_identity_fields: ['name'],
            writable_fields: ['name', 'status', 'details', 'business_note'],
          },
        },
      })), { status: 200 });
    }
    if (method === 'POST' && pathname === '/v2/data/objects') {
      const encoded = JSON.stringify(body);
      const previous = operations.get(body.operation_key);
      if (previous && previous.encoded !== encoded) {
        return new Response(JSON.stringify(errorEnvelope('operation_key_conflict', 409)), { status: 409 });
      }
      const payload = writeEnvelope({
        operationKey: body.operation_key, objectType: body.object_type, values: body.values, replayed: Boolean(previous),
      });
      operations.set(body.operation_key, { encoded, payload });
      return new Response(JSON.stringify(payload), { status: 200 });
    }
    if (method === 'PATCH' && pathname === '/v2/data/objects/acceptance_dynamic_objects/101') {
      const payload = writeEnvelope({
        operationKey: body.operation_key, objectType: 'acceptance_dynamic_objects', values: body.changes, update: true,
      });
      operations.set(body.operation_key, { encoded: JSON.stringify(body), payload });
      return new Response(JSON.stringify(payload), { status: 200 });
    }
    if (method === 'DELETE' && pathname === '/v2/data/objects/acceptance_dynamic_objects/101') {
      const payload = writeEnvelope({ operationKey: body.operation_key, objectType: 'acceptance_dynamic_objects', values: { name: 'deleted' }, deleted: true });
      operations.set(body.operation_key, { encoded: JSON.stringify(body), payload });
      return new Response(JSON.stringify(payload), { status: 200 });
    }
    if (method === 'GET' && pathname.startsWith('/v2/data/operations/')) {
      const operationKey = decodeURIComponent(pathname.split('/').at(-1));
      const item = operations.get(operationKey);
      if (!item) return new Response(JSON.stringify(errorEnvelope('operation_not_found', 404)), { status: 404 });
      return new Response(JSON.stringify(envelope(item.payload.data.receipt)), { status: 200 });
    }
    if (method === 'GET' && (pathname.startsWith('/v2/data/') || pathname.startsWith('/v2/ui/'))) {
      return new Response(JSON.stringify(envelope({ endpoint: pathname })), { status: 200 });
    }
    return new Response(JSON.stringify(errorEnvelope('operation_not_allowed', 405)), { status: 405 });
  };

  const runtime = createWriteBridgeRuntime(config, { fetchImpl });
  await runtime.listen();
  try {
    const health = await fetch(`${base}/healthz`).then((response) => response.json());
    assert.equal(health.service, 'middle-platform-unified-business-data-mcp');
    assert.equal(health.version, WRITE_BRIDGE_VERSION);
    assert.deepEqual(health.operations, [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES]);
    assert.equal(health.capability_source, 'unified_api_manifest');
    assert.equal(health.delete, true);
    assert.equal(health.mode, 'unified_business_data');

    const metadata = await fetch(`${base}/.well-known/oauth-authorization-server`).then((response) => response.json());
    const registration = await fetch(metadata.registration_endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: [callbackUri], token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_name: 'Canonical bridge test',
      }),
    }).then((response) => response.json());
    const tokens = await ownerAuthorize({ base, metadata, registration, ownerSecret, callbackUri });
    assert.equal(tokens.scope, 'business:read business:write');

    // This request intentionally fails protocol validation after parsing. It
    // proves the transport accepts the complete approved 1MiB UTF-8 body
    // without dispatching an upstream business request.
    const bodyAtLimit = jsonAtUtf8Bytes({ jsonrpc: '2.0', id: 'capacity-body-001', method: 'not-a-real-method', params: {} }, MCP_BODY_MAX_BYTES, '中');
    const upstreamBeforeCapacity = upstream.length;
    const acceptedAtLimit = await fetch(`${base}/mcp`, {
      method: 'POST', headers: { Authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json' }, body: bodyAtLimit,
    });
    assert.notEqual(acceptedAtLimit.status, 413);
    assert.equal(upstream.length, upstreamBeforeCapacity);
    const rejectedAboveLimit = await fetch(`${base}/mcp`, {
      method: 'POST', headers: { Authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json' },
      body: jsonAtUtf8Bytes({ jsonrpc: '2.0', id: 'capacity-body-002', method: 'not-a-real-method', params: {} }, MCP_BODY_MAX_BYTES + 1, '中'),
    });
    assert.equal(rejectedAboveLimit.status, 413);
    assert.equal(upstream.length, upstreamBeforeCapacity);

    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
    });
    const client = new Client({ name: 'canonical-write-bridge-test', version: '1.0.0' });
    await client.connect(transport);
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map((tool) => tool.name), [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES]);
    assert.equal(tools.tools.length, 12);
    assert.equal(tools.tools.find((tool) => tool.name === 'get_write_contract').annotations.readOnlyHint, true);
    assert.equal(tools.tools.find((tool) => tool.name === 'get_write_receipt').annotations.readOnlyHint, true);
    assert.equal(tools.tools.find((tool) => tool.name === 'create_business_object').annotations.readOnlyHint, false);
    assert.equal(tools.tools.find((tool) => tool.name === 'delete_business_object').annotations.destructiveHint, true);
    assert.ok(tools.tools.every((tool) => tool.annotations.idempotentHint === true));

    const contract = await client.callTool({ name: 'get_write_contract', arguments: {} });
    assert.equal(contract.structuredContent.data.object_count, 27);
    assert.equal(contract.structuredContent.data.delete, true);
    const readManifest = await client.callTool({ name: 'get_business_object_manifest', arguments: {} });
    assert.equal(readManifest.structuredContent.data.object_count, 27);
    const remainingReads = await Promise.all([
      client.callTool({ name: 'query_business_objects', arguments: { objectType: 'projects' } }),
      client.callTool({ name: 'get_business_object_exact', arguments: { objectType: 'projects', recordId: 1 } }),
      client.callTool({ name: 'get_business_object_placement', arguments: { objectType: 'projects', recordId: 1 } }),
      client.callTool({ name: 'list_frontend_pages', arguments: {} }),
      client.callTool({ name: 'get_frontend_page_contract', arguments: { pageKey: 'central_platform_home' } }),
    ]);
    assert.ok(remainingReads.every((entry) => entry.isError === undefined));
    const retiredTools = [
      'get_cockpit_overview', 'get_project_detail', 'list_project_os_objects', 'get_domain_and_workflow_status',
      'get_central_platform_overview', 'get_central_section_detail', 'get_central_project_detail',
      'get_central_work_item_detail', 'list_central_platform_objects', 'get_central_reference_and_rules',
    ];
    const retiredResults = await Promise.all(retiredTools.map((name) => client.callTool({ name, arguments: {} })));
    assert.ok(retiredResults.every((entry) => entry.isError === true));

    const createArgs = {
      objectType: 'acceptance_dynamic_objects',
      operationKey: '.Canonical:Create.20260816.001',
      values: { name: '[SYNTH][AUTO_CLEAN] canonical bridge test', status: 'draft', details: 'safe synthetic test', business_note: 'test only' },
    };
    const created = await client.callTool({ name: 'create_business_object', arguments: createArgs });
    assert.equal(created.structuredContent.data.receipt.status, 'committed');
    const replay = await client.callTool({ name: 'create_business_object', arguments: createArgs });
    assert.equal(replay.structuredContent.data.replayed, true);
    assert.equal(replay.structuredContent.data.record.id, created.structuredContent.data.record.id);
    const conflict = await client.callTool({
      name: 'create_business_object', arguments: { ...createArgs, values: { ...createArgs.values, details: 'different payload' } },
    });
    assert.equal(conflict.isError, true);
    assert.equal(conflict.structuredContent.error.code, 'operation_key_conflict');

    const updated = await client.callTool({
      name: 'update_business_object',
      arguments: {
        objectType: 'acceptance_dynamic_objects', recordId: 101,
        operationKey: ':Canonical.Update.20260816.001', expectedUpdatedAt: updatedAt[0],
        changes: { status: 'active', details: 'executed once' },
      },
    });
    assert.equal(updated.structuredContent.data.record.updatedAt, updatedAt[1]);
    const receipt = await client.callTool({
      name: 'get_write_receipt', arguments: { operationKey: ':Canonical.Update.20260816.001' },
    });
    assert.equal(receipt.structuredContent.data.status, 'committed');
    const deleted = await client.callTool({
      name: 'delete_business_object',
      arguments: { objectType: 'acceptance_dynamic_objects', recordId: 101, operationKey: 'Delete.Canonical.20260817.001', expectedUpdatedAt: updatedAt[1] },
    });
    assert.equal(deleted.structuredContent.data.deleted, true);
    const batch = await client.callTool({
      name: 'execute_business_object_batch',
      arguments: { operations: [
        { action: 'create', objectType: 'acceptance_dynamic_objects', operationKey: '.Batch:Create.001', values: { name: 'batch one' } },
        { action: 'update', objectType: 'acceptance_dynamic_objects', recordId: 101, operationKey: ':Batch.Update.001', expectedUpdatedAt: updatedAt[0], changes: { status: 'active' } },
      ] },
    });
    assert.equal(batch.structuredContent.summary.committed, 2);
    await client.close();

    assert.equal(operations.size, 5);
    assert.ok(upstream.every((call) => call.pathname.startsWith('/v2/data/') || call.pathname.startsWith('/v2/ui/')));
    assert.equal(upstream.some((call) => call.pathname.startsWith('/api/')), false);
  } finally {
    await runtime.close();
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test('ChatGPT callback bootstrap accepts historical write scope only as a generic business-scope alias', async () => {
  const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-write-oauth-bootstrap-'));
  const provider = new ProjectOsOAuthProvider({
    issuerUrl: 'https://write.example.test', resourceUrl: 'https://write.example.test/mcp',
    signingSecret: randomBytes(32).toString('base64url'), statePath: join(stateRoot, 'oauth-state.json'),
    trustedRedirectUris: [], allowChatgptRedirectBootstrap: true,
    defaultScopes: ['business:read', 'business:write'], requiredScopes: ['business:read', 'business:write'], supportedScopes: ['business:read', 'business:write', 'offline_access'],
    scopeAliases: { 'mcp:write': ['business:read', 'business:write'] },
  });
  await provider.ready();
  try {
    const client = await provider.registerClient({
      redirect_uris: ['https://chatgpt.com/connector/oauth/CanonicalBridge123'], client_name: 'ChatGPT bootstrap',
    });
    assert.equal(client.scope, 'business:read business:write offline_access');
    await assert.rejects(() => provider.registerClient({
      redirect_uris: ['https://attacker.example/connector/oauth/CanonicalBridge123'], client_name: 'attacker',
    }), /trusted callback allowlist/);
    await provider.authorize(client, {
      scopes: ['mcp:write'], redirectUri: client.redirect_uris[0], resource: new URL('https://write.example.test/mcp'), codeChallenge: 'test',
    }, { redirect() {} });
    await assert.rejects(() => provider.authorize(client, {
      scopes: ['mcp:read'], redirectUri: client.redirect_uris[0], resource: new URL('https://write.example.test/mcp'), codeChallenge: 'test',
    }, { redirect() {} }), /scope is not allowed/i);
  } finally {
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test('Codex loopback configuration is opt-in and defaults to false', () => {
  const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-codex-loopback-config-'));
  const base = {
    NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '31234', PUBLIC_BASE_URL: 'http://127.0.0.1:31234',
    UNIFIED_API_BASE_URL: 'https://api.example.test', UNIFIED_API_WRITE_KEY: randomBytes(32).toString('base64url'),
    MCP_AUTH_SIGNING_SECRET: randomBytes(32).toString('base64url'), MCP_OWNER_SECRET: randomBytes(32).toString('base64url'),
    MCP_AUTH_STATE_PATH: join(stateRoot, 'oauth-state.json'), MCP_TRUSTED_REDIRECT_URIS: 'http://127.0.0.1:31234/callback',
  };
  try {
    assert.equal(loadWriteBridgeConfig(base).allowCodexLoopbackCallbacks, false);
    assert.equal(loadWriteBridgeConfig({ ...base, MCP_ALLOW_CODEX_LOOPBACK_CALLBACKS: 'true' }).allowCodexLoopbackCallbacks, true);
    assert.equal(loadWriteBridgeConfig({ ...base, MCP_ALLOW_CODEX_LOOPBACK_CALLBACKS: '1' }).allowCodexLoopbackCallbacks, false);
  } finally {
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test('Codex loopback redirects require opt-in and remain exact, local, and port-bound', async () => {
  const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-codex-loopback-'));
  const issuerUrl = 'https://write.example.test';
  const resourceUrl = `${issuerUrl}/mcp`;
  const callback = 'https://chatgpt.com/connector/oauth/CanonicalBridge123';
  const options = {
    issuerUrl, resourceUrl,
    signingSecret: randomBytes(32).toString('base64url'), statePath: join(stateRoot, 'oauth-state.json'),
    trustedRedirectUris: [callback],
    defaultScopes: ['business:read', 'business:write'], requiredScopes: ['business:read', 'business:write'],
    supportedScopes: ['business:read', 'business:write', 'offline_access'],
  };
  const loopbacks = [
    'http://localhost:43123/oauth/callback',
    'http://127.0.0.1:43124/callback',
    'http://[::1]:43125/callback',
  ];
  const rejected = [
    'http://0.0.0.0:43123/callback', 'http://192.168.1.10:43123/callback',
    'http://localhost.evil:43123/callback', 'http://user@localhost:43123/callback',
    'http://localhost:43123/callback?x=1', 'http://localhost:43123/callback#fragment',
    'http://localhost/callback', 'https://localhost:43123/callback', 'http://localhost:0/callback',
  ];
  const disabled = new ProjectOsOAuthProvider(options);
  await disabled.ready();
  try {
    await assert.rejects(() => disabled.registerClient({ redirect_uris: [loopbacks[0]], client_name: 'Codex disabled' }), /trusted callback allowlist/);
  } finally {
    // Both providers use the same test-only state path; close by deleting it once below.
  }
  const enabled = new ProjectOsOAuthProvider({ ...options, allowCodexLoopbackCallbacks: true });
  await enabled.ready();
  try {
    for (const redirectUri of loopbacks) {
      const client = await enabled.registerClient({ redirect_uris: [redirectUri], client_name: 'Codex loopback' });
      assert.deepEqual(client.redirect_uris, [redirectUri]);
    }
    for (const redirectUri of rejected) {
      await assert.rejects(() => enabled.registerClient({ redirect_uris: [redirectUri], client_name: 'attacker' }), /trusted callback allowlist/);
    }
    const chatgpt = await enabled.registerClient({ redirect_uris: [callback], client_name: 'ChatGPT retained' });
    assert.deepEqual(chatgpt.redirect_uris, [callback]);

    const redirectUri = loopbacks[0];
    const client = await enabled.registerClient({ redirect_uris: [redirectUri], client_name: 'Codex exactness' });
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const issueCode = () => enabled.sign({
      kind: 'authorization_code', clientId: client.client_id, redirectUri, codeChallenge: challenge,
      scopes: ['business:read', 'business:write', 'offline_access'], resource: resourceUrl,
    }, 'oauth-code', 300);
    await assert.rejects(
      async () => enabled.exchangeAuthorizationCode(client, await issueCode(), verifier, `${redirectUri}/different`, new URL(resourceUrl)),
      /redirect_uri does not match the authorization code/,
    );
    await assert.rejects(
      async () => enabled.exchangeAuthorizationCode(client, await issueCode(), 'wrong-verifier', redirectUri, new URL(resourceUrl)),
      /code_verifier does not match the challenge/,
    );
  } finally {
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test('service performs only generic validation and forwards caller-selected object and fields unchanged', async () => {
  const calls = [];
  const client = {
    getWriteContract: async (args) => { calls.push(['manifest', args]); return { data: { object_count: 27 } }; },
    createBusinessObject: async (args) => { calls.push(['create', args]); return { data: { record: { id: 1 } } }; },
    updateBusinessObject: async (args) => { calls.push(['update', args]); return { data: { record: { id: args.recordId } } }; },
    getWriteReceipt: async (args) => { calls.push(['receipt', args]); return { data: { status: 'committed' } }; },
  };
  const service = new WriteBridgeService(client);
  await service.getWriteContract({ objectType: 'projects' });
  await service.createBusinessObject({
    objectType: 'projects', operationKey: 'legacy.special.command.001',
    values: { name: 'caller value', description: 'caller description', status: 'draft' },
  });
  await service.updateBusinessObject({
    objectType: 'projects', recordId: 19, operationKey: 'canonical.update.002',
    expectedUpdatedAt: '2026-08-16T00:00:00.000Z', changes: { description: 'new value' },
  });
  await service.getWriteReceipt({ operationKey: 'canonical.update.002' });
  assert.deepEqual(calls, [
    ['manifest', { objectType: 'projects' }],
    ['create', {
      objectType: 'projects', operationKey: 'legacy.special.command.001',
      values: { name: 'caller value', description: 'caller description', status: 'draft' },
    }],
    ['update', {
      objectType: 'projects', recordId: 19, operationKey: 'canonical.update.002',
      expectedUpdatedAt: '2026-08-16T00:00:00.000Z', changes: { description: 'new value' },
    }],
    ['receipt', { operationKey: 'canonical.update.002' }],
  ]);
  assert.throws(() => service.createBusinessObject({
    objectType: '../unsafe', operationKey: 'canonical.invalid.001', values: { name: 'x' },
  }), (error) => error.code === 'invalid_object_type');
  assert.throws(() => service.updateBusinessObject({
    objectType: 'projects', recordId: 19, operationKey: 'canonical.invalid.002',
    expectedUpdatedAt: 'not-a-date', changes: { description: 'x' },
  }), (error) => error.code === 'invalid_expected_updated_at');
  assert.doesNotThrow(() => service.getWriteReceipt({ operationKey: '.Upper:Key.001' }));
  assert.throws(() => service.getWriteReceipt({ operationKey: 'bad+key.001' }), (error) => error.code === 'invalid_operation_key');
  assert.throws(() => service.getWriteReceipt({ operationKey: 'bad key.001' }), (error) => error.code === 'invalid_operation_key');
});

test('write values and changes allow 512KiB UTF-8 JSON exactly and reject one byte over before upstream', async () => {
  const calls = [];
  const client = {
    createBusinessObject: async (args) => { calls.push(['create', args]); return { data: { receipt: { status: 'committed' } } }; },
    updateBusinessObject: async (args) => { calls.push(['update', args]); return { data: { receipt: { status: 'committed' } } }; },
  };
  const service = new WriteBridgeService(client);
  const asciiAtLimit = JSON.parse(jsonAtUtf8Bytes({ details: '', padding: '' }, WRITE_BRIDGE_POLICY.MAX_WRITE_JSON_BYTES, 'a'));
  const cjkAtLimit = JSON.parse(jsonAtUtf8Bytes({ details: '', padding: '' }, WRITE_BRIDGE_POLICY.MAX_WRITE_JSON_BYTES, '中'));
  await service.createBusinessObject({ objectType: 'acceptance_dynamic_objects', operationKey: 'capacity.values.ascii.001', values: asciiAtLimit });
  await service.updateBusinessObject({ objectType: 'acceptance_dynamic_objects', recordId: 101, operationKey: 'capacity.changes.cjk.001', expectedUpdatedAt: generatedAt, changes: cjkAtLimit });
  assert.equal(calls.length, 2);
  assert.equal(Buffer.byteLength(JSON.stringify(calls[0][1].values), 'utf8'), WRITE_BRIDGE_POLICY.MAX_WRITE_JSON_BYTES);
  assert.equal(Buffer.byteLength(JSON.stringify(calls[1][1].changes), 'utf8'), WRITE_BRIDGE_POLICY.MAX_WRITE_JSON_BYTES);
  assert.throws(() => service.createBusinessObject({
    objectType: 'acceptance_dynamic_objects', operationKey: 'capacity.values.over.001',
    values: JSON.parse(jsonAtUtf8Bytes({ details: '', padding: '' }, WRITE_BRIDGE_POLICY.MAX_WRITE_JSON_BYTES + 1, '中')),
  }), (error) => error.code === 'write_payload_too_large' && error.status === 413);
  assert.equal(calls.length, 2);
});

test('batch validates its complete structure before upstream writes, then reports sequential partial truthfully', async () => {
  const calls = [];
  const client = {
    createBusinessObject: async (args) => { calls.push(['create', args.operationKey]); return { data: { receipt: { status: 'committed', operation_key: args.operationKey } } }; },
    updateBusinessObject: async (args) => {
      calls.push(['update', args.operationKey]);
      throw Object.assign(new Error('stale_record_version'), { code: 'stale_record_version', status: 409, payload: errorEnvelope('stale_record_version', 409) });
    },
    deleteBusinessObject: async (args) => { calls.push(['delete', args.operationKey]); return { data: { receipt: { status: 'committed', operation_key: args.operationKey } } }; },
  };
  const service = new WriteBridgeService(client);
  const create = { action: 'create', objectType: 'projects', operationKey: '.Batch:Preflight.001', values: { name: 'one' } };
  const update = { action: 'update', objectType: 'projects', recordId: 19, operationKey: ':Batch.Preflight.002', expectedUpdatedAt: generatedAt, changes: { name: 'two' } };
  const deleted = { action: 'delete', objectType: 'projects', recordId: 19, operationKey: 'Batch.Preflight.003', expectedUpdatedAt: generatedAt };

  await assert.rejects(() => service.executeSequentialBatch({ operations: [create, { ...create }] }), (error) => error.code === 'duplicate_batch_operation_key');
  await assert.rejects(() => service.executeSequentialBatch({ operations: Array.from({ length: 101 }, () => create) }), (error) => error.code === 'invalid_batch_operations');
  assert.deepEqual(calls, []);

  const result = await service.executeSequentialBatch({ operations: [create, update, deleted] });
  assert.deepEqual(calls, [
    ['create', '.Batch:Preflight.001'], ['update', ':Batch.Preflight.002'], ['delete', 'Batch.Preflight.003'],
  ]);
  assert.deepEqual(result.summary, { total: 3, committed: 2, failed: 1, partial: true });
  assert.equal(result.items[0].receipt.status, 'committed');
  assert.equal(result.items[1].error.code, 'stale_record_version');
  assert.equal(result.items[2].receipt.status, 'committed');

  const hundred = Array.from({ length: 100 }, (_, index) => ({
    action: 'create', objectType: 'projects', operationKey: `capacity.batch.${String(index).padStart(3, '0')}`,
    values: { name: `capacity ${index}` },
  }));
  const hundredResult = await service.executeSequentialBatch({ operations: hundred });
  assert.deepEqual(hundredResult.summary, { total: 100, committed: 100, failed: 0, partial: false });
  assert.equal(calls.length, 103);
});

test('client retries a lost create response with the same operation key and returns the replayed receipt', async () => {
  let calls = 0;
  let persistedBody = null;
  const fetchImpl = async (_url, init) => {
    calls += 1;
    const body = JSON.parse(init.body);
    if (calls === 1) {
      persistedBody = body;
      throw new Error('connection lost after upstream commit');
    }
    assert.deepEqual(body, persistedBody);
    return new Response(JSON.stringify(writeEnvelope({
      operationKey: body.operation_key, objectType: body.object_type, values: body.values, replayed: true,
    })), { status: 200 });
  };
  const client = new UnifiedWriteApiClient({
    baseUrl: 'https://api.example.test', apiKey: randomBytes(32).toString('base64url'), fetchImpl, sleep: async () => {}, maxAttempts: 2,
  });
  const result = await client.createBusinessObject({
    objectType: 'acceptance_dynamic_objects', operationKey: 'canonical.lost.response.001',
    values: { name: '[SYNTH] lost response recovery', status: 'draft' },
  });
  assert.equal(calls, 2);
  assert.equal(result.data.replayed, true);
  assert.equal(result.data.receipt.status, 'committed');
  assert.equal(result.data.record.id, 101);
});

test('API fail-closed errors are preserved without bridge-side success conversion', async () => {
  const fetchImpl = async () => new Response(JSON.stringify(errorEnvelope('idempotent_identity_unavailable', 409)), { status: 409 });
  const client = new UnifiedWriteApiClient({
    baseUrl: 'https://api.example.test', apiKey: randomBytes(32).toString('base64url'), fetchImpl, maxAttempts: 1,
  });
  const service = new WriteBridgeService(client);
  await assert.rejects(
    () => service.createBusinessObject({
      objectType: 'bugs', operationKey: 'canonical.unsafe.create.001', values: { title: 'must fail closed' },
    }),
    (error) => error.status === 409 && error.payload?.error?.code === 'idempotent_identity_unavailable',
  );
});
