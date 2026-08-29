import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const project = '054415a1-91e7-4378-8d6e-b48c80d774fc';
const environment = 'staging';
const service = 'dd805d9b-a8f6-43fb-aded-a01e1489f619';
const serviceName = 'nocobase-unified-api-write-bridge-u5';
const keychainService = 'com.indivisual.nocobase.chatgpt-write-mcp.u5.20260816';
const actionKeychainService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const publicBaseUrl = 'https://nocobase-unified-api-write-bridge-u5-staging.up.railway.app';
const unifiedApiBaseUrl = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
const trustedRedirectUri = 'https://chatgpt.com/connector/oauth/cnRzc4fUZiRP';

function railway(args, options = {}) {
  return execFileSync('npx', [
    '--yes', '@railway/cli@5.40.0', ...args,
    '--project', project, '--environment', environment, '--service', service,
  ], { encoding: 'utf8', ...options });
}

function keychainRead(sourceService, account) {
  return execFileSync('security', ['find-generic-password', '-s', sourceService, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function keychainEnsure(account) {
  try {
    return keychainRead(keychainService, account);
  } catch {
    const value = randomBytes(48).toString('base64url');
    execFileSync('security', ['add-generic-password', '-U', '-s', keychainService, '-a', account, '-w', value], { stdio: 'ignore' });
    return value;
  }
}

for (const variable of [
  'NODE_ENV=production',
  'HOST=0.0.0.0',
  'PORT=3000',
  'MCP_PROFILE=write_bridge',
  `PUBLIC_BASE_URL=${publicBaseUrl}`,
  `UNIFIED_API_BASE_URL=${unifiedApiBaseUrl}`,
  'MCP_AUTH_STATE_PATH=/app/write-oauth-state/write-oauth-state.json',
  `MCP_TRUSTED_REDIRECT_URIS=${trustedRedirectUri}`,
  'MCP_ALLOW_CHATGPT_CALLBACK_BOOTSTRAP=false',
  'MCP_ALLOW_CODEX_LOOPBACK_CALLBACKS=true',
]) {
  railway(['variable', 'set', variable, '--skip-deploys'], { stdio: 'ignore' });
}

for (const [key, value] of [
  ['UNIFIED_API_WRITE_KEY', keychainRead(actionKeychainService, 'action_api_key')],
  ['MCP_AUTH_SIGNING_SECRET', keychainEnsure('mcp_auth_signing_secret')],
  ['MCP_OWNER_SECRET', keychainEnsure('mcp_owner_secret')],
]) {
  if (value.length < 32) throw new Error(`${key.toLowerCase()}_too_short`);
  railway(['variable', 'set', key, '--stdin', '--skip-deploys'], {
    input: `${value}\n`, stdio: ['pipe', 'ignore', 'ignore'],
  });
}

const variables = JSON.parse(railway(['variable', 'list', '--json']));
const expected = [
  'HOST', 'MCP_ALLOW_CHATGPT_CALLBACK_BOOTSTRAP', 'MCP_ALLOW_CODEX_LOOPBACK_CALLBACKS', 'MCP_AUTH_SIGNING_SECRET', 'MCP_AUTH_STATE_PATH',
  'MCP_OWNER_SECRET', 'MCP_PROFILE', 'NODE_ENV', 'PORT', 'PUBLIC_BASE_URL', 'UNIFIED_API_BASE_URL',
  'MCP_TRUSTED_REDIRECT_URIS', 'UNIFIED_API_WRITE_KEY',
].sort();
const keys = Object.keys(variables).filter((key) => expected.includes(key)).sort();
if (JSON.stringify(keys) !== JSON.stringify(expected)) throw new Error('railway_variable_key_mismatch');

console.log(JSON.stringify({
  result: 'PASS',
  service: serviceName,
  serviceId: service,
  environment,
  publicBaseUrl,
  configuredKeys: keys,
  callbackBootstrap: false,
  trustedRedirectUri,
  ownerAuthenticationRequired: true,
  secretValuesRecorded: false,
}, null, 2));
