import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const phase = process.argv[2];
if (!['prepare', 'verify1', 'verify2', 'cleanup'].includes(phase)) throw new Error('usage: prepare|verify1|verify2|cleanup');

const here = dirname(fileURLToPath(import.meta.url));
const auditRoot = resolve(here, '..', '..');
const evidencePath = resolve(auditRoot, 'evidence', 'u2-r3', 'remote-restart-persistence-sanitized.json');
const endpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const keychainService = 'com.indivisual.nocobase.mcp-restart-test.20260811';
const accounts = ['client_id', 'active_access', 'active_refresh', 'revoked_access', 'rotated_access', 'rotated_refresh'];

function keychainSet(account, value) {
  execFileSync('security', ['add-generic-password', '-U', '-s', keychainService, '-a', account, '-w', value], { stdio: 'ignore' });
}

function keychainGet(account) {
  return execFileSync('security', ['find-generic-password', '-s', keychainService, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function keychainDelete(account) {
  try { execFileSync('security', ['delete-generic-password', '-s', keychainService, '-a', account], { stdio: 'ignore' }); } catch { /* absent is already clean */ }
}

function cleanup() {
  for (const account of accounts) keychainDelete(account);
}

function form(values) {
  return new URLSearchParams(values).toString();
}

async function metadata() {
  const response = await fetch(`${endpoint}/.well-known/oauth-authorization-server`);
  assert.equal(response.status, 200);
  return response.json();
}

async function authorize(meta, clientId, scopes) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = new URL(meta.authorization_endpoint);
  for (const [key, value] of Object.entries({
    response_type: 'code', client_id: clientId, redirect_uri: callback, scope: scopes,
    state: randomBytes(12).toString('base64url'), code_challenge: challenge,
    code_challenge_method: 'S256', resource: `${endpoint}/mcp`,
  })) url.searchParams.set(key, value);
  const authorization = await fetch(url, { redirect: 'manual' });
  assert.equal(authorization.status, 302);
  const callbackUrl = new URL(authorization.headers.get('location'));
  assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
  const tokenResponse = await fetch(meta.token_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
      grant_type: 'authorization_code', code: callbackUrl.searchParams.get('code'), client_id: clientId,
      redirect_uri: callback, code_verifier: verifier, resource: `${endpoint}/mcp`,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  return tokenResponse.json();
}

async function refresh(meta, clientId, refreshToken) {
  return fetch(meta.token_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, resource: `${endpoint}/mcp` }),
  });
}

async function revokedStatus(accessToken) {
  return (await fetch(`${endpoint}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'restart-probe', version: '1' } } }),
  })).status;
}

async function overview(accessToken) {
  const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const client = new Client({ name: 'u2-r3-restart-probe', version: '0.1.5' });
  await client.connect(transport);
  try {
    const tools = await client.listTools();
    const result = await client.callTool({ name: 'get_cockpit_overview', arguments: { recentLimit: 4 } });
    assert.equal(result.isError, undefined);
    return { toolCount: tools.tools.length, totals: JSON.parse(result.content[0].text).totals };
  } finally {
    await client.close();
  }
}

function readEvidence() {
  try { return JSON.parse(readFileSync(evidencePath, 'utf8')); } catch { return {}; }
}

function writeEvidence(evidence) {
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
}

if (phase === 'cleanup') {
  cleanup();
  console.log(JSON.stringify({ result: 'PASS', cleanup: true, secretValuesRecorded: false }));
} else if (phase === 'prepare') {
  cleanup();
  const meta = await metadata();
  const registered = await fetch(meta.registration_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [callback], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_name: 'U2-R3 durable restart probe',
    }),
  });
  assert.equal(registered.status, 201);
  const clientId = (await registered.json()).client_id;
  const active = await authorize(meta, clientId, 'mcp:read offline_access');
  const revoked = await authorize(meta, clientId, 'mcp:read');
  const revocation = await fetch(meta.revocation_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ token: revoked.access_token, client_id: clientId }),
  });
  assert.equal(revocation.status, 200);
  assert.equal(await revokedStatus(revoked.access_token), 401);
  assert.equal((await overview(active.access_token)).toolCount, 4);
  keychainSet('client_id', clientId);
  keychainSet('active_access', active.access_token);
  keychainSet('active_refresh', active.refresh_token);
  keychainSet('revoked_access', revoked.access_token);
  writeEvidence({
    taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2-R3',
    generatedAt: new Date().toISOString(), endpoint, result: 'PENDING_RESTART',
    prepare: { dcrStatus: registered.status, tokenIssued: true, refreshIssued: true, revokedStatus: 401, toolCount: 4 },
    boundaries: { tokenValuesRecorded: false, secretsStoredTemporarilyInMacOsKeychain: true, nocobaseMutationRequests: 0 },
  });
  console.log(JSON.stringify({ result: 'PASS_PREPARED', dcrStatus: 201, revokedStatus: 401, toolCount: 4, secretValuesRecorded: false }, null, 2));
} else if (phase === 'verify1') {
  const meta = await metadata();
  const clientId = keychainGet('client_id');
  const activeAccess = keychainGet('active_access');
  const activeRefresh = keychainGet('active_refresh');
  const revokedAccess = keychainGet('revoked_access');
  const active = await overview(activeAccess);
  const stillRevoked = await revokedStatus(revokedAccess);
  assert.equal(stillRevoked, 401);
  const rotatedResponse = await refresh(meta, clientId, activeRefresh);
  assert.equal(rotatedResponse.status, 200);
  const rotated = await rotatedResponse.json();
  assert.ok(rotated.refresh_token);
  const replay = await refresh(meta, clientId, activeRefresh);
  assert.equal(replay.status, 400);
  keychainSet('rotated_access', rotated.access_token);
  keychainSet('rotated_refresh', rotated.refresh_token);
  const evidence = readEvidence();
  evidence.result = 'PASS_FIRST_RESTART_PENDING_SECOND';
  evidence.firstRestart = { activeAccessToolCount: active.toolCount, refreshStatus: 200, oldRefreshReplayStatus: replay.status, revokedStatus: stillRevoked };
  writeEvidence(evidence);
  console.log(JSON.stringify({ result: evidence.result, ...evidence.firstRestart, secretValuesRecorded: false }, null, 2));
} else {
  const meta = await metadata();
  const clientId = keychainGet('client_id');
  const originalRefresh = keychainGet('active_refresh');
  const revokedAccess = keychainGet('revoked_access');
  const rotatedAccess = keychainGet('rotated_access');
  const rotatedRefresh = keychainGet('rotated_refresh');
  const active = await overview(rotatedAccess);
  const secondRotationResponse = await refresh(meta, clientId, rotatedRefresh);
  assert.equal(secondRotationResponse.status, 200);
  const twiceRotated = await secondRotationResponse.json();
  const finalOverview = await overview(twiceRotated.access_token);
  const originalReplay = await refresh(meta, clientId, originalRefresh);
  assert.equal(originalReplay.status, 400);
  const stillRevoked = await revokedStatus(revokedAccess);
  assert.equal(stillRevoked, 401);
  const evidence = readEvidence();
  evidence.result = 'PASS';
  evidence.completedAt = new Date().toISOString();
  evidence.secondRestart = {
    previousAccessToolCount: active.toolCount,
    rotatedRefreshStatus: secondRotationResponse.status,
    twiceRotatedAccessToolCount: finalOverview.toolCount,
    totals: finalOverview.totals,
    originalRefreshReplayStatus: originalReplay.status,
    revokedStatus: stillRevoked,
  };
  evidence.boundaries.secretsStoredTemporarilyInMacOsKeychain = false;
  writeEvidence(evidence);
  cleanup();
  console.log(JSON.stringify({ result: 'PASS', ...evidence.secondRestart, secretValuesRecorded: false }, null, 2));
}
