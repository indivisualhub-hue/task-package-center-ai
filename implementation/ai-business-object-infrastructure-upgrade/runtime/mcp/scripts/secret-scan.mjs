import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sidecarRoot = resolve(here, '..');
const auditRoot = resolve(sidecarRoot, '..');
const evidencePath = resolve(auditRoot, 'evidence', 'u2-r3', 'secret-scan.json');
const sidecarKeychainService = 'com.indivisual.nocobase.chatgpt-readonly-mcp.20260811';
const adminKeychainService = 'com.indivisual.nocobase.staging.20260809';

function keychain(service, account) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function files(dir, output = []) {
  for (const name of readdirSync(dir).sort()) {
    if (['node_modules', '.git', '.railway'].includes(name)) continue;
    const path = resolve(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) files(path, output);
    else if (path !== evidencePath) output.push(path);
  }
  return output;
}

const knownSecrets = [
  keychain(adminKeychainService, 'admin_password'),
  keychain(sidecarKeychainService, 'nocobase_read_token'),
  keychain(sidecarKeychainService, 'nocobase_service_password'),
  keychain(sidecarKeychainService, 'mcp_auth_signing_secret'),
  keychain(sidecarKeychainService, 'mcp_owner_secret'),
].filter((value) => value.length >= 12);
const patterns = [
  ['private_key_pem', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['jwt_literal', /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['bearer_literal', /Authorization["']?\s*:\s*["']Bearer [A-Za-z0-9._~-]{20,}/i],
  ['openai_key_literal', /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ['railway_token_literal', /\brw_[A-Za-z0-9_-]{20,}\b/],
];
const scanned = files(auditRoot);
const knownSecretFiles = [];
const patternMatches = [];
for (const path of scanned) {
  const buffer = readFileSync(path);
  if (knownSecrets.some((secret) => buffer.includes(Buffer.from(secret)))) knownSecretFiles.push(relative(auditRoot, path));
  const text = buffer.toString('utf8');
  for (const [name, regex] of patterns) {
    if (regex.test(text)) patternMatches.push({ file: relative(auditRoot, path), pattern: name });
  }
}
if (knownSecretFiles.length || patternMatches.length) {
  console.error(JSON.stringify({ knownSecretFiles, patternMatches, secretValuesRecorded: false }, null, 2));
  throw new Error('secret_scan_failed');
}
const evidence = {
  taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2-R3', generatedAt: new Date().toISOString(), result: 'PASS',
  scanRoot: auditRoot, filesScanned: scanned.length, knownSecretsCompared: knownSecrets.length,
  knownSecretMatches: 0, genericSecretPatternMatches: 0,
  secretsReadFrom: ['macOS Keychain only'], secretValuesRecorded: false,
};
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify(evidence, null, 2));
