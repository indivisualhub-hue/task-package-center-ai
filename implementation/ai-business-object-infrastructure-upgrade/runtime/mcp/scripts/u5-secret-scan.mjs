import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';

const implementationRoot = resolve(import.meta.dirname, '../../..');
const researchRoot = resolve(implementationRoot, '../gpt-direct-write-bridge-research-20260816');
const writeBridgeKeychainService = 'com.indivisual.nocobase.chatgpt-write-mcp.u5.20260816';
const actionKeychainService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';

function keychain(service, account) {
  return execFileSync('security', [
    'find-generic-password', '-s', service, '-a', account, '-w',
  ], { encoding: 'utf8' }).trim();
}

function files(root, current = root, output = []) {
  for (const name of readdirSync(current).sort()) {
    if (['.git', '.railway', 'node_modules', 'coverage', 'dist'].includes(name)) continue;
    const path = resolve(current, name);
    const stat = statSync(path);
    if (stat.isDirectory()) files(root, path, output);
    else output.push({ root, path });
  }
  return output;
}

const knownSecrets = [
  keychain(actionKeychainService, 'action_api_key'),
  keychain(actionKeychainService, 'unified_api_read_key'),
  keychain(writeBridgeKeychainService, 'mcp_auth_signing_secret'),
  keychain(writeBridgeKeychainService, 'mcp_owner_secret'),
].filter((value) => value.length >= 12);

const patterns = [
  ['private_key_pem', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['jwt_literal', /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['bearer_literal', /Authorization["']?\s*:\s*["']Bearer [A-Za-z0-9._~-]{20,}/i],
  ['openai_key_literal', /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ['railway_token_literal', /\brw_[A-Za-z0-9_-]{20,}\b/],
  ['oauth_code_callback_literal', /chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+\?(?:[^\s"']*&)?code=[A-Za-z0-9._~-]{12,}/],
];

const scanned = [...files(implementationRoot), ...files(researchRoot)];
const knownSecretFiles = [];
const patternMatches = [];
for (const { root, path } of scanned) {
  const buffer = readFileSync(path);
  const label = `${root === implementationRoot ? 'implementation' : 'research'}/${relative(root, path)}`;
  if (knownSecrets.some((secret) => buffer.includes(Buffer.from(secret)))) knownSecretFiles.push(label);
  const text = buffer.toString('utf8');
  for (const [pattern, regex] of patterns) {
    if (regex.test(text)) patternMatches.push({ file: label, pattern });
  }
}

if (knownSecretFiles.length || patternMatches.length) {
  console.error(JSON.stringify({
    result: 'FAIL', knownSecretFiles, patternMatches, secretValuesRecorded: false,
  }, null, 2));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({
    result: 'PASS',
    roots: [implementationRoot, researchRoot],
    filesScanned: scanned.length,
    knownSecretsCompared: knownSecrets.length,
    knownSecretMatches: 0,
    genericSecretPatternMatches: 0,
    secretsReadFrom: ['macOS Keychain only'],
    secretValuesRecorded: false,
  }, null, 2));
}
