import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const service = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const workerDir = decodeURIComponent(new URL('../worker/', import.meta.url).pathname);

function secret(account) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

const scratch = mkdtempSync(join(tmpdir(), 'dune-worker-secrets-'));
const secretsFile = join(scratch, 'secrets.json');
try {
  chmodSync(scratch, 0o700);
  const actionKey = secret('action_api_key');
  const readKey = secret('unified_api_read_key');
  if (actionKey === readKey) throw new Error('unified_read_key_matches_write_key');
  writeFileSync(secretsFile, JSON.stringify({
    ACTION_API_KEY: actionKey,
    NOCOBASE_API_KEY: secret('nocobase_api_key'),
    UNIFIED_API_READ_KEY: readKey,
  }), { mode: 0o600 });
  const result = spawnSync('/opt/homebrew/bin/npx', ['--yes', 'wrangler@4.123.0', 'deploy', '--secrets-file', secretsFile, '--message', 'MTE15-CHAT-ARCHIVE-UI-V052-20260830'], {
    cwd: workerDir,
    encoding: 'utf8',
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) process.stderr.write(`${result.error.message}\n`);
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
