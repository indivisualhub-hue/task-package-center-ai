import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const service = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const account = 'unified_api_read_key';
const rotate = process.argv.includes('--rotate');

function read(name) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', name, '-w'], { encoding: 'utf8' }).trim();
}

let created = false;
let rotated = false;
let readKey;
try {
  readKey = read(account);
} catch {
  readKey = randomBytes(32).toString('base64url');
  execFileSync('security', ['add-generic-password', '-U', '-s', service, '-a', account, '-w', readKey], { stdio: 'ignore' });
  created = true;
}

if (rotate) {
  readKey = randomBytes(32).toString('base64url');
  execFileSync('security', ['add-generic-password', '-U', '-s', service, '-a', account, '-w', readKey], { stdio: 'ignore' });
  rotated = true;
}

const writeKey = read('action_api_key');
if (!readKey || readKey.length < 32) throw new Error('unified_read_key_too_short');
if (readKey === writeKey) throw new Error('unified_read_key_matches_write_key');
if (read(account) !== readKey) throw new Error('unified_read_key_readback_failed');

console.log(JSON.stringify({
  result: 'PASS',
  keychainService: service,
  account,
  created,
  rotated,
  present: true,
  distinctFromWriteKey: true,
  secretValueRecorded: false,
}, null, 2));
