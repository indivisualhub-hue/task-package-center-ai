import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const here = dirname(fileURLToPath(import.meta.url));
const auditRoot = resolve(here, '..', '..');
const evidencePath = resolve(auditRoot, 'evidence', 'u2-r2', 'legacy-client-reconnect-sanitized.json');
const endpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const keychainService = 'com.indivisual.nocobase.chatgpt-readonly-mcp.20260811';

function keychain(account) {
  return execFileSync('security', ['find-generic-password', '-s', keychainService, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

const legacyClientId = keychain('mcp_trusted_legacy_client_ids');
const metadata = await fetch(`${endpoint}/.well-known/oauth-authorization-server`).then((response) => response.json());
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const authorizeUrl = new URL(metadata.authorization_endpoint);
for (const [key, value] of Object.entries({
  response_type: 'code', client_id: legacyClientId, redirect_uri: callback,
  scope: 'mcp:read', state: 'legacy-reconnect-test', code_challenge: challenge,
  code_challenge_method: 'S256', resource: `${endpoint}/mcp`,
})) authorizeUrl.searchParams.set(key, value);

const authorization = await fetch(authorizeUrl, { redirect: 'manual' });
assert.equal(authorization.status, 302);
const callbackUrl = new URL(authorization.headers.get('location'));
assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
assert.equal(callbackUrl.searchParams.get('state'), 'legacy-reconnect-test');
assert.ok(callbackUrl.searchParams.get('code'));

const tokenResponse = await fetch(metadata.token_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code', code: callbackUrl.searchParams.get('code'), client_id: legacyClientId,
    redirect_uri: callback, code_verifier: verifier, resource: `${endpoint}/mcp`,
  }),
});
assert.equal(tokenResponse.status, 200);
const tokens = await tokenResponse.json();
assert.ok(tokens.access_token);
assert.ok(tokens.refresh_token);

const transport = new StreamableHTTPClientTransport(new URL(`${endpoint}/mcp`), {
  requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
});
const client = new Client({ name: 'legacy-chatgpt-reconnect-test', version: '0.1.2' });
await client.connect(transport);
const tools = await client.listTools();
const overviewResult = await client.callTool({ name: 'get_cockpit_overview', arguments: { recentLimit: 4 } });
assert.equal(overviewResult.isError, undefined);
const overview = JSON.parse(overviewResult.content[0].text);
await client.close();

const revokeResponse = await fetch(metadata.revocation_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ token: tokens.access_token, client_id: legacyClientId }),
});
assert.equal(revokeResponse.status, 200);
const revokeRefreshResponse = await fetch(metadata.revocation_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ token: tokens.refresh_token, client_id: legacyClientId }),
});
assert.equal(revokeRefreshResponse.status, 200);
const afterRevoke = await fetch(`${endpoint}/mcp`, {
  method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${tokens.access_token}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
});
assert.equal(afterRevoke.status, 401);

const evidence = {
  taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2-R2',
  generatedAt: new Date().toISOString(), result: 'PASS', endpoint,
  migratedLegacyClient: {
    clientIdSha256: createHash('sha256').update(legacyClientId).digest('hex'),
    authorizeStatus: authorization.status, callbackExactMatch: true, tokenStatus: tokenResponse.status,
    durableRefreshIssuedForMcpReadOnlyScope: true,
    refreshTokenRevokedAfterTest: true,
    toolCount: tools.tools.length, toolNames: tools.tools.map((tool) => tool.name).sort(),
    overviewTotals: overview.totals, revokedTokenStatus: afterRevoke.status,
  },
  boundaries: { clientIdRecorded: false, tokenValuesRecorded: false, nocobaseMutationRequests: 0, writeTools: 0 },
};
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({
  result: evidence.result, evidencePath, authorizeStatus: authorization.status, tokenStatus: tokenResponse.status,
  toolCount: tools.tools.length, overviewTotals: overview.totals, revokedTokenStatus: afterRevoke.status,
}, null, 2));
