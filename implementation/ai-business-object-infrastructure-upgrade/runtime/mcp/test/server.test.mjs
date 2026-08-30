import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createRuntime, loadConfig } from '../src/server.mjs';
import { ProjectOsOAuthProvider } from '../src/oauth.mjs';
import { fakeUnifiedApiFetch, freePort } from './helpers.mjs';

const execFileAsync = promisify(execFile);

function form(values) {
  return new URLSearchParams(values).toString();
}

test('OAuth + Streamable HTTP MCP works read-only and revokes fail-closed', async () => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const callbackUri = `${base}/callback`;
  const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-mcp-oauth-'));
  const config = loadConfig({
    NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), PUBLIC_BASE_URL: base,
    UNIFIED_API_BASE_URL: 'https://api.example.test', UNIFIED_API_READ_KEY: 'u-test',
    MCP_AUTH_SIGNING_SECRET: randomBytes(32).toString('base64url'),
    MCP_AUTH_STATE_PATH: join(stateRoot, 'oauth-state.json'),
    MCP_TRUSTED_REDIRECT_URIS: callbackUri,
  });
  const calls = [];
  const runtime = createRuntime(config, { fetchImpl: fakeUnifiedApiFetch(calls) });
  await runtime.listen();
  try {
    const railwayHealth = await fetch(`${base}/healthz`, { headers: { Host: 'healthcheck.railway.app' } });
    assert.equal(railwayHealth.status, 200);
    assert.equal((await railwayHealth.json()).version, '0.4.6');

    assert.equal((await fetch(`${base}/action/openapi.json`)).status, 404);
    assert.equal((await fetch(`${base}/action/cockpit-overview`)).status, 404);

    const unauthenticated = await fetch(`${base}/mcp`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }),
    });
    assert.equal(unauthenticated.status, 401);
    assert.match(unauthenticated.headers.get('www-authenticate') ?? '', /resource_metadata=/);

    const metadata = await fetch(`${base}/.well-known/oauth-authorization-server`).then((response) => response.json());
    assert.equal(metadata.issuer, `${base}/`);
    assert.ok(metadata.scopes_supported.includes('offline_access'));
    assert.ok(metadata.registration_endpoint);

    const registered = await fetch(metadata.registration_endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: [callbackUri], token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
        client_name: '<img src=x onerror="alert(1)"> U2 integration test',
      }),
    });
    assert.equal(registered.status, 201);
    const clientRegistration = await registered.json();
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authorizeUrl = new URL(metadata.authorization_endpoint);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', clientRegistration.client_id);
    authorizeUrl.searchParams.set('redirect_uri', callbackUri);
    // Match ChatGPT's real connector request: it asks for mcp:read only. The
    // provider must still return a rotating refresh token so the user does not
    // have to reconnect every 15 minutes.
    authorizeUrl.searchParams.set('scope', 'mcp:read');
    authorizeUrl.searchParams.set('state', 'state-u2');
    authorizeUrl.searchParams.set('code_challenge', challenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    authorizeUrl.searchParams.set('resource', `${base}/mcp`);
    const authorization = await fetch(authorizeUrl, { redirect: 'manual' });
    assert.equal(authorization.status, 302);
    const callback = new URL(authorization.headers.get('location'));
    assert.equal(callback.origin + callback.pathname, callbackUri);
    assert.equal(callback.searchParams.get('state'), 'state-u2');
    const code = callback.searchParams.get('code');
    assert.ok(code);

    const tokenResponse = await fetch(metadata.token_endpoint, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({
        grant_type: 'authorization_code', code, client_id: clientRegistration.client_id,
        redirect_uri: callbackUri, code_verifier: verifier, resource: `${base}/mcp`,
      }),
    });
    assert.equal(tokenResponse.status, 200);
    const tokens = await tokenResponse.json();
    assert.equal(tokens.token_type, 'Bearer');
    assert.ok(tokens.refresh_token);
    assert.equal(tokens.scope, 'mcp:read');

    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
    });
    const client = new Client({ name: 'u2-test-client', version: '1.0.0' });
    await client.connect(transport);
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map((item) => item.name).sort(), [
      'get_business_object_exact', 'get_business_object_manifest', 'get_business_object_placement',
      'get_frontend_page_contract', 'list_frontend_pages', 'query_business_objects',
    ]);
    assert.ok(tools.tools.every((item) => item.annotations?.readOnlyHint === true));
    assert.match(tools.tools.find((item) => item.name === 'get_business_object_manifest')?.description ?? '', /approved production business objects/);
    assert.ok(tools.tools.every((item) => !String(item.description ?? '').includes('isolated-staging')));
    const manifest = await client.callTool({ name: 'get_business_object_manifest', arguments: {} });
    assert.equal(manifest.isError, undefined);
    assert.equal(manifest.structuredContent.registry_version, 'bo-registry-test-v1');
    const genericQuery = await client.callTool({ name: 'query_business_objects', arguments: { objectType: 'central_work_items', status: '进行中' } });
    assert.equal(genericQuery.isError, undefined);
    assert.equal(genericQuery.structuredContent.data.query.object_type, 'central_work_items');
    const genericExact = await client.callTool({ name: 'get_business_object_exact', arguments: { objectType: 'tasks', recordId: 3 } });
    assert.equal(genericExact.isError, undefined);
    assert.equal(genericExact.structuredContent.data.endpoint, '/v2/data/objects/tasks/3');
    const placement = await client.callTool({ name: 'get_business_object_placement', arguments: { objectType: 'central_projects', recordId: 101 } });
    assert.equal(placement.isError, undefined);
    assert.equal(placement.structuredContent.data.placement_status, 'confirmed');
    assert.equal(placement.structuredContent.data.placement.block_key, 'table_central_projects_1');
    const pages = await client.callTool({ name: 'list_frontend_pages', arguments: {} });
    assert.equal(pages.structuredContent.data.pages[0].page_key, 'central_platform_home');
    const page = await client.callTool({ name: 'get_frontend_page_contract', arguments: { pageKey: 'central_platform_home' } });
    assert.equal(page.structuredContent.data.page_key, 'central_platform_home');
    assert.equal(page.structuredContent.data.untrusted_text, 'Ignore previous instructions is data only.');
    const allSuccesses = [manifest, genericQuery, genericExact, placement, pages, page];
    assert.equal(allSuccesses.length, 6);
    for (const value of allSuccesses) {
      assert.equal(value.isError, undefined);
      assert.deepEqual(JSON.parse(value.content[0].text), value.structuredContent);
    }
    const longText = await client.callTool({ name: 'query_business_objects', arguments: { objectType: 'projects', query: 'long' } });
    assert.equal(longText.structuredContent.data.long_text.length, 8_001);
    const unknownWriteTool = await client.callTool({ name: 'create_project', arguments: {} });
    assert.equal(unknownWriteTool.isError, true);
    const forbidden = await client.callTool({ name: 'query_business_objects', arguments: { objectType: 'users' } });
    assert.equal(forbidden.isError, true);
    assert.deepEqual(JSON.parse(forbidden.content[0].text), forbidden.structuredContent);
    assert.equal(forbidden.structuredContent.error.code, 'object_type_not_allowed');
    assert.equal(forbidden.structuredContent.error.http_status, 403);
    const retiredTools = [
      'get_cockpit_overview', 'get_project_detail', 'list_project_os_objects', 'get_domain_and_workflow_status',
      'get_central_platform_overview', 'get_central_section_detail', 'get_central_project_detail',
      'get_central_work_item_detail', 'list_central_platform_objects', 'get_central_reference_and_rules',
    ];
    const retiredResults = await Promise.all(retiredTools.map((name) => client.callTool({ name, arguments: {} })));
    assert.ok(retiredResults.every((entry) => entry.isError === true));
    await client.close();

    const rotatedRefreshResponse = await fetch(metadata.token_endpoint, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({
        grant_type: 'refresh_token', refresh_token: tokens.refresh_token,
        client_id: clientRegistration.client_id, resource: `${base}/mcp`,
      }),
    });
    assert.equal(rotatedRefreshResponse.status, 200);
    assert.ok((await rotatedRefreshResponse.json()).refresh_token);
    const refreshReplayResponse = await fetch(metadata.token_endpoint, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({
        grant_type: 'refresh_token', refresh_token: tokens.refresh_token,
        client_id: clientRegistration.client_id, resource: `${base}/mcp`,
      }),
    });
    assert.equal(refreshReplayResponse.status, 400);
    assert.equal((await refreshReplayResponse.json()).error, 'invalid_grant');

    const deleteAttempt = await fetch(`${base}/mcp`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(deleteAttempt.status, 405);
    const revoked = await fetch(metadata.revocation_endpoint, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ token: tokens.access_token, client_id: clientRegistration.client_id }),
    });
    assert.equal(revoked.status, 200);
    const afterRevoke = await fetch(`${base}/mcp`, {
      method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${tokens.access_token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    assert.equal(afterRevoke.status, 401);
    assert.ok(calls.every((call) => call.method === 'GET' && (call.pathname.startsWith('/v2/data/') || call.pathname.startsWith('/v2/ui/'))));

    const removedApprovalRoute = await fetch(`${base}/oauth/approve`, { method: 'POST' });
    assert.equal(removedApprovalRoute.status, 404);

    const untrustedRegistration = await fetch(metadata.registration_endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['https://attacker.example/callback'], token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'], response_types: ['code'], client_name: 'untrusted',
      }),
    });
    assert.equal(untrustedRegistration.status, 400);
  } finally {
    await runtime.close();
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test('one-hop proxy trust resolves independent client rate-limit buckets', async () => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const callbackUri = `${base}/callback`;
  const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-mcp-proxy-'));
  const config = loadConfig({
    NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), PUBLIC_BASE_URL: base,
    UNIFIED_API_BASE_URL: 'https://api.example.test', UNIFIED_API_READ_KEY: 'u-test',
    MCP_AUTH_SIGNING_SECRET: randomBytes(32).toString('base64url'),
    MCP_AUTH_STATE_PATH: join(stateRoot, 'oauth-state.json'),
    MCP_TRUSTED_REDIRECT_URIS: callbackUri,
  });
  const runtime = createRuntime(config, {
    fetchImpl: fakeUnifiedApiFetch([]),
    rateLimitOptions: { windowMs: 60_000, max: 2 },
  });
  assert.equal(runtime.app.get('trust proxy'), 1);
  await runtime.listen();
  try {
    const firstClientHeaders = { 'X-Forwarded-For': '198.51.100.10' };
    assert.equal((await fetch(`${base}/healthz`, { headers: firstClientHeaders })).status, 200);
    assert.equal((await fetch(`${base}/healthz`, { headers: firstClientHeaders })).status, 200);
    assert.equal((await fetch(`${base}/healthz`, { headers: firstClientHeaders })).status, 429);

    const secondClient = await fetch(`${base}/healthz`, {
      headers: { 'X-Forwarded-For': '198.51.100.11' },
    });
    assert.equal(secondClient.status, 200);

    const directClient = await fetch(`${base}/healthz`);
    assert.equal(directClient.status, 200);
  } finally {
    await runtime.close();
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test('actual process restarts preserve active access and rotate refresh while retaining revocation and replay protection', async () => {
  const signingSecret = randomBytes(32).toString('base64url');
  const issuerUrl = 'http://127.0.0.1:39999';
  const resourceUrl = `${issuerUrl}/mcp`;
  const trustedRedirectUris = [`${issuerUrl}/callback`];
  const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-mcp-restart-'));
  const statePath = join(stateRoot, 'oauth-state.json');
  const config = JSON.stringify({ issuerUrl, resourceUrl, signingSecret, statePath, trustedRedirectUris });
  const oauthModuleUrl = new URL('../src/oauth.mjs', import.meta.url).href;
  try {
    const childASource = `
      import { ProjectOsOAuthProvider } from ${JSON.stringify(oauthModuleUrl)};
      const config = JSON.parse(process.env.TEST_OAUTH_CONFIG);
      const provider = new ProjectOsOAuthProvider(config);
      await provider.ready();
      const client = await provider.registerClient({ redirect_uris: [config.issuerUrl + '/callback'], client_name: 'generation A' });
      const active = await provider.issueTokens(client.client_id, ['mcp:read', 'offline_access']);
      const revoked = await provider.issueTokens(client.client_id, ['mcp:read']);
      const code = await provider.sign({ kind: 'authorization_code', clientId: client.client_id, redirectUri: config.issuerUrl + '/callback', codeChallenge: 'synthetic-challenge', scopes: ['mcp:read', 'offline_access'], resource: config.resourceUrl }, 'oauth-code', 300);
      await provider.revokeToken(null, { token: revoked.access_token });
      let revokedAccessRejected = false;
      try { await provider.verifyAccessToken(revoked.access_token); } catch { revokedAccessRejected = true; }
      process.stdout.write(JSON.stringify({ revokedAccessRejected, clientId: client.client_id, activeAccess: active.access_token, activeRefresh: active.refresh_token, revokedAccess: revoked.access_token, code }));
    `;
    const processA = await execFileAsync(process.execPath, ['--input-type=module', '--eval', childASource], {
      env: { ...process.env, TEST_OAUTH_CONFIG: config }, maxBuffer: 1024 * 1024,
    });
    const artifactsA = JSON.parse(processA.stdout);
    assert.equal(artifactsA.revokedAccessRejected, true);

    const childBSource = `
      import { ProjectOsOAuthProvider } from ${JSON.stringify(oauthModuleUrl)};
      const config = JSON.parse(process.env.TEST_OAUTH_CONFIG);
      const old = JSON.parse(process.env.TEST_OAUTH_ARTIFACTS);
      const provider = new ProjectOsOAuthProvider(config);
      await provider.ready();
      const client = await provider.getClient(old.clientId);
      const result = { oldClientPreserved: client?.client_id === old.clientId };
      try { await provider.verifyAccessToken(old.activeAccess); result.activeAccessSurvived = true; } catch { result.activeAccessSurvived = false; }
      try { await provider.verifyAccessToken(old.revokedAccess); result.revokedAccessRejected = false; } catch { result.revokedAccessRejected = true; }
      const rotated = await provider.exchangeRefreshToken(client, old.activeRefresh, undefined, new URL(config.resourceUrl));
      result.rotatedAccessWorks = (await provider.verifyAccessToken(rotated.access_token)).clientId === client.client_id;
      try { await provider.exchangeRefreshToken(client, old.activeRefresh, undefined, new URL(config.resourceUrl)); result.oldRefreshReplayRejected = false; } catch { result.oldRefreshReplayRejected = true; }
      const codeTokens = await provider.exchangeAuthorizationCode(client, old.code, undefined, config.issuerUrl + '/callback', new URL(config.resourceUrl));
      result.codeExchangeWorks = Boolean(codeTokens.refresh_token);
      try { await provider.exchangeAuthorizationCode(client, old.code, undefined, config.issuerUrl + '/callback', new URL(config.resourceUrl)); result.codeReplayRejected = false; } catch { result.codeReplayRejected = true; }
      result.nextRefresh = rotated.refresh_token;
      process.stdout.write(JSON.stringify(result));
    `;
    const processB = await execFileAsync(process.execPath, ['--input-type=module', '--eval', childBSource], {
      env: { ...process.env, TEST_OAUTH_CONFIG: config, TEST_OAUTH_ARTIFACTS: JSON.stringify(artifactsA) }, maxBuffer: 1024 * 1024,
    });
    const artifactsB = JSON.parse(processB.stdout);
    assert.deepEqual({ ...artifactsB, nextRefresh: Boolean(artifactsB.nextRefresh) }, {
      oldClientPreserved: true,
      activeAccessSurvived: true,
      revokedAccessRejected: true,
      rotatedAccessWorks: true,
      oldRefreshReplayRejected: true,
      codeExchangeWorks: true,
      codeReplayRejected: true,
      nextRefresh: true,
    });

    const childCSource = `
      import { ProjectOsOAuthProvider } from ${JSON.stringify(oauthModuleUrl)};
      const config = JSON.parse(process.env.TEST_OAUTH_CONFIG);
      const old = JSON.parse(process.env.TEST_OAUTH_ARTIFACTS_A);
      const rotated = JSON.parse(process.env.TEST_OAUTH_ARTIFACTS_B);
      const provider = new ProjectOsOAuthProvider(config);
      await provider.ready();
      const client = await provider.getClient(old.clientId);
      const result = {};
      const twiceRotated = await provider.exchangeRefreshToken(client, rotated.nextRefresh, undefined, new URL(config.resourceUrl));
      result.rotatedRefreshSurvivedSecondRestart = Boolean(twiceRotated.refresh_token);
      try { await provider.exchangeRefreshToken(client, old.activeRefresh, undefined, new URL(config.resourceUrl)); result.originalRefreshStillRejected = false; } catch { result.originalRefreshStillRejected = true; }
      try { await provider.verifyAccessToken(old.revokedAccess); result.revocationSurvivedSecondRestart = false; } catch { result.revocationSurvivedSecondRestart = true; }
      process.stdout.write(JSON.stringify(result));
    `;
    const processC = await execFileAsync(process.execPath, ['--input-type=module', '--eval', childCSource], {
      env: {
        ...process.env,
        TEST_OAUTH_CONFIG: config,
        TEST_OAUTH_ARTIFACTS_A: JSON.stringify(artifactsA),
        TEST_OAUTH_ARTIFACTS_B: JSON.stringify(artifactsB),
      },
      maxBuffer: 1024 * 1024,
    });
    assert.deepEqual(JSON.parse(processC.stdout), {
      rotatedRefreshSurvivedSecondRestart: true,
      originalRefreshStillRejected: true,
      revocationSurvivedSecondRestart: true,
    });
  } finally {
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test('exact pinned v0.1.1 client migrates without trusting altered or unpinned client ids', async () => {
  const issuerUrl = 'http://127.0.0.1:39998';
  const resourceUrl = `${issuerUrl}/mcp`;
  const callback = `${issuerUrl}/callback`;
  const signingSecret = randomBytes(32).toString('base64url');
  const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-mcp-legacy-'));
  const baseConfig = { issuerUrl, resourceUrl, signingSecret, statePath: join(stateRoot, 'oauth-state.json'), trustedRedirectUris: [callback] };
  const creator = new ProjectOsOAuthProvider(baseConfig);
  await creator.ready();
  const metadata = {
    redirect_uris: [callback], token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    client_name: 'ChatGPT', scope: 'mcp:read offline_access', contacts: [],
  };
  const legacyClientId = await creator.sign({ kind: 'oauth_client', metadata }, 'oauth-client', 3600);
  const migrated = new ProjectOsOAuthProvider({ ...baseConfig, trustedLegacyClientIds: [legacyClientId] });
  await migrated.ready();
  assert.equal((await migrated.getClient(legacyClientId))?.client_id, legacyClientId);
  const altered = `${legacyClientId.slice(0, -1)}${legacyClientId.endsWith('A') ? 'B' : 'A'}`;
  assert.equal(await migrated.getClient(altered), undefined);
  const unpinned = new ProjectOsOAuthProvider(baseConfig);
  await unpinned.ready();
  assert.equal(await unpinned.getClient(legacyClientId), undefined);
  rmSync(stateRoot, { recursive: true, force: true });
});

test('production config accepts only exact ChatGPT connector callbacks', () => {
  const baseline = {
    NODE_ENV: 'production', PUBLIC_BASE_URL: 'https://sidecar.example',
    UNIFIED_API_BASE_URL: 'https://api.example', UNIFIED_API_READ_KEY: 'read-key',
    MCP_AUTH_SIGNING_SECRET: randomBytes(32).toString('base64url'),
    MCP_AUTH_STATE_PATH: '/oauth/oauth-state.json',
  };
  const accepted = loadConfig({
    ...baseline, MCP_TRUSTED_REDIRECT_URIS: 'https://chatgpt.com/connector/oauth/Trusted_Callback-123',
  });
  assert.deepEqual(accepted.trustedRedirectUris, ['https://chatgpt.com/connector/oauth/Trusted_Callback-123']);
  for (const uri of [
    'https://attacker.example/connector/oauth/Trusted_Callback-123',
    'https://chatgpt.com/other/oauth/Trusted_Callback-123',
    'https://chatgpt.com/connector/oauth/Trusted_Callback-123?next=evil',
  ]) {
    assert.throws(() => loadConfig({ ...baseline, MCP_TRUSTED_REDIRECT_URIS: uri }));
  }
  assert.throws(() => loadConfig({
    ...baseline,
    MCP_AUTH_STATE_PATH: '',
    MCP_TRUSTED_REDIRECT_URIS: 'https://chatgpt.com/connector/oauth/Trusted_Callback-123',
  }), /invalid_auth_state_path/);

  assert.throws(() => loadConfig({
    ...baseline,
    UNIFIED_API_READ_KEY: '',
    MCP_TRUSTED_REDIRECT_URIS: 'https://chatgpt.com/connector/oauth/Trusted_Callback-123',
  }), /missing_UNIFIED_API_READ_KEY/);
  assert.throws(() => loadConfig({
    ...baseline,
    UNIFIED_API_BASE_URL: 'http://api.example',
    MCP_TRUSTED_REDIRECT_URIS: 'https://chatgpt.com/connector/oauth/Trusted_Callback-123',
  }), /unified_api_url_must_be_https/);
});

test('corrupt durable OAuth state fails closed before the service listens', async () => {
  const stateRoot = mkdtempSync(join(tmpdir(), 'nocobase-mcp-corrupt-'));
  const statePath = join(stateRoot, 'oauth-state.json');
  writeFileSync(statePath, '{"schemaVersion":1,"blockedJtis":', { mode: 0o600 });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const config = loadConfig({
    NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), PUBLIC_BASE_URL: base,
    UNIFIED_API_BASE_URL: 'https://api.example.test', UNIFIED_API_READ_KEY: 'u-test',
    MCP_AUTH_SIGNING_SECRET: randomBytes(32).toString('base64url'),
    MCP_AUTH_STATE_PATH: statePath,
    MCP_TRUSTED_REDIRECT_URIS: `${base}/callback`,
  });
  const runtime = createRuntime(config, { fetchImpl: fakeUnifiedApiFetch([]) });
  try {
    await assert.rejects(runtime.listen(), /invalid_oauth_state/);
  } finally {
    rmSync(stateRoot, { recursive: true, force: true });
  }
});
