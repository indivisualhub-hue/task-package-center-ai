import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const phase = process.argv[2];
if (!['prepare', 'verify', 'cleanup'].includes(phase)) throw new Error('usage: prepare|verify|cleanup');

const endpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const keychainService = 'com.indivisual.nocobase.chatgpt-ro-incident-probe.20260812';
const accounts = ['client_id', 'access_token', 'refresh_token'];

function keychainSet(account, value) {
  execFileSync('security', ['add-generic-password', '-U', '-s', keychainService, '-a', account, '-w', value], { stdio: 'ignore' });
}

function keychainGet(account) {
  return execFileSync('security', ['find-generic-password', '-s', keychainService, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function keychainDelete(account) {
  try { execFileSync('security', ['delete-generic-password', '-s', keychainService, '-a', account], { stdio: 'ignore' }); } catch { /* absent */ }
}

function form(values) {
  return new URLSearchParams(values).toString();
}

async function metadata() {
  const response = await fetch(`${endpoint}/.well-known/oauth-authorization-server`);
  assert.equal(response.status, 200);
  return response.json();
}

async function listToolsAndMaybeOverview(accessToken, includeOverview) {
  const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const client = new Client({ name: 'chatgpt-ro-incident-probe', version: '0.1.6' });
  await client.connect(transport);
  try {
    const tools = await client.listTools();
    const output = { toolCount: tools.tools.length, toolNames: tools.tools.map((tool) => tool.name).sort() };
    if (includeOverview) {
      const result = await client.callTool({ name: 'get_cockpit_overview', arguments: { recentLimit: 4 } });
      assert.equal(result.isError, undefined);
      output.totals = JSON.parse(result.content[0].text).totals;
    }
    return output;
  } finally {
    await client.close();
  }
}

if (phase === 'cleanup') {
  for (const account of accounts) keychainDelete(account);
  console.log(JSON.stringify({ result: 'PASS', localSecretsRemoved: true, secretValuesRecorded: false }));
} else if (phase === 'prepare') {
  for (const account of accounts) keychainDelete(account);
  const meta = await metadata();
  const registrationResponse = await fetch(meta.registration_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [callback], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      client_name: 'ChatGPT RO incident pre-deploy persistence probe',
    }),
  });
  assert.equal(registrationResponse.status, 201);
  const registration = await registrationResponse.json();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorizeUrl = new URL(meta.authorization_endpoint);
  for (const [key, value] of Object.entries({
    response_type: 'code', client_id: registration.client_id, redirect_uri: callback,
    scope: 'mcp:read offline_access', state: randomBytes(12).toString('base64url'),
    code_challenge: challenge, code_challenge_method: 'S256', resource: `${endpoint}/mcp`,
  })) authorizeUrl.searchParams.set(key, value);
  const authorization = await fetch(authorizeUrl, { redirect: 'manual' });
  assert.equal(authorization.status, 302);
  const callbackUrl = new URL(authorization.headers.get('location'));
  const tokenResponse = await fetch(meta.token_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
      grant_type: 'authorization_code', code: callbackUrl.searchParams.get('code'), client_id: registration.client_id,
      redirect_uri: callback, code_verifier: verifier, resource: `${endpoint}/mcp`,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  const tokens = await tokenResponse.json();
  const beforeDeploy = await listToolsAndMaybeOverview(tokens.access_token, false);
  assert.equal(beforeDeploy.toolCount, 4);
  keychainSet('client_id', registration.client_id);
  keychainSet('access_token', tokens.access_token);
  keychainSet('refresh_token', tokens.refresh_token);
  console.log(JSON.stringify({ result: 'PASS_PREPARED', dcrStatus: 201, tokenStatus: 200, ...beforeDeploy, secretValuesRecorded: false }, null, 2));
} else {
  const meta = await metadata();
  const clientId = keychainGet('client_id');
  const accessToken = keychainGet('access_token');
  const refreshToken = keychainGet('refresh_token');
  const afterDeploy = await listToolsAndMaybeOverview(accessToken, true);
  assert.equal(afterDeploy.toolCount, 4);
  const rotationResponse = await fetch(meta.token_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, resource: `${endpoint}/mcp` }),
  });
  assert.equal(rotationResponse.status, 200);
  const replayResponse = await fetch(meta.token_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, resource: `${endpoint}/mcp` }),
  });
  assert.equal(replayResponse.status, 400);
  const rotatedTokens = await rotationResponse.json();
  const revokeAccess = await fetch(meta.revocation_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ token: accessToken, client_id: clientId }),
  });
  const revokeRotatedAccess = await fetch(meta.revocation_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ token: rotatedTokens.access_token, client_id: clientId }),
  });
  const revokeRotatedRefresh = await fetch(meta.revocation_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ token: rotatedTokens.refresh_token, client_id: clientId }),
  });
  assert.equal(revokeAccess.status, 200);
  assert.equal(revokeRotatedAccess.status, 200);
  assert.equal(revokeRotatedRefresh.status, 200);
  console.log(JSON.stringify({ result: 'PASS', preDeployAccessSurvived: true, refreshRotationStatus: 200, oldRefreshReplayStatus: 400, ...afterDeploy, secretValuesRecorded: false }, null, 2));
}
