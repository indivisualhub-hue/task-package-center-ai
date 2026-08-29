import { execFileSync } from 'node:child_process';

const project = '054415a1-91e7-4378-8d6e-b48c80d774fc';
const environment = 'staging';
const service = 'nocobase-project-os-readonly-mcp-v01';
const keychainService = 'com.indivisual.nocobase.chatgpt-readonly-mcp.20260811';
const actionKeychainService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const publicBaseUrl = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const unifiedApiBaseUrl = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
const trustedRedirectUri = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';

function keychain(account, sourceService = keychainService) {
  return execFileSync('security', ['find-generic-password', '-s', sourceService, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function railway(args, options = {}) {
  return execFileSync('npx', [
    '--yes', '@railway/cli@5.40.0', ...args,
    '--project', project, '--environment', environment, '--service', service,
  ], { encoding: 'utf8', ...options });
}

for (const variable of [
  'NODE_ENV=production',
  'HOST=0.0.0.0',
  'PORT=3000',
  `PUBLIC_BASE_URL=${publicBaseUrl}`,
  `UNIFIED_API_BASE_URL=${unifiedApiBaseUrl}`,
  'NOCOBASE_BASE_URL=https://nocobase-app-staging.up.railway.app',
  'NOCOBASE_READ_ROLE=chatgpt_project_os_readonly_v01',
  'NOCOBASE_READ_USERNAME=chatgpt_project_os_readonly_v01',
  `MCP_TRUSTED_REDIRECT_URIS=${trustedRedirectUri}`,
]) {
  railway(['variable', 'set', variable, '--skip-deploys'], { stdio: 'ignore' });
}

for (const [key, account, sourceService] of [
  ['NOCOBASE_READ_PASSWORD', 'nocobase_service_password', keychainService],
  ['MCP_AUTH_SIGNING_SECRET', 'mcp_auth_signing_secret', keychainService],
  ['MCP_TRUSTED_LEGACY_CLIENT_IDS', 'mcp_trusted_legacy_client_ids', keychainService],
  ['UNIFIED_API_READ_KEY', 'unified_api_read_key', actionKeychainService],
]) {
  railway(['variable', 'set', key, '--stdin', '--skip-deploys'], {
    input: `${keychain(account, sourceService)}\n`, stdio: ['pipe', 'ignore', 'ignore'],
  });
}

const variables = JSON.parse(railway(['variable', 'list', '--json']));
const expected = [
  'HOST', 'MCP_AUTH_SIGNING_SECRET', 'MCP_TRUSTED_LEGACY_CLIENT_IDS', 'MCP_TRUSTED_REDIRECT_URIS', 'NOCOBASE_BASE_URL',
  'NOCOBASE_READ_PASSWORD', 'NOCOBASE_READ_ROLE', 'NOCOBASE_READ_USERNAME', 'NODE_ENV', 'PORT', 'PUBLIC_BASE_URL',
  'UNIFIED_API_BASE_URL', 'UNIFIED_API_READ_KEY',
];
const keys = Object.keys(variables).filter((key) => expected.includes(key)).sort();
if (JSON.stringify(keys) !== JSON.stringify(expected.sort())) throw new Error('railway_variable_key_mismatch');
console.log(JSON.stringify({ result: 'PASS', service, environment, configuredKeys: keys, secretValuesRecorded: false }, null, 2));
