import { execFileSync } from 'node:child_process';
import { buildServer, serviceFromEnvironment } from '../src/server.mjs';

const keychainService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const keychain = (account) => execFileSync(
  'security',
  ['find-generic-password', '-s', keychainService, '-a', account, '-w'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
).trim();

const port = Number(process.env.PORT || 38761);
const env = {
  ...process.env,
  NOCOBASE_BASE_URL: 'https://nocobase-app-staging.up.railway.app',
  NOCOBASE_API_KEY: keychain('nocobase_api_key'),
  NOCOBASE_ROLE: 'chatgpt_action_task_rw_v01',
  OPERATION_STATE_PATH: process.env.OPERATION_STATE_PATH ?? './.data/operations.json',
};
const server = buildServer({
  service: serviceFromEnvironment(env),
  actionApiKey: keychain('action_api_key'),
  publicBaseUrl: process.env.PUBLIC_BASE_URL || `http://127.0.0.1:${port}`,
});
server.listen(port, '127.0.0.1', () => process.stdout.write(`READY:${port}\n`));
