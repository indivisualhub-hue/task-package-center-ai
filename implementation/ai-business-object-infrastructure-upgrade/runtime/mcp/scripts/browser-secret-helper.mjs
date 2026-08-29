import { execFileSync } from 'node:child_process';

const keychainService = 'com.indivisual.nocobase.chatgpt-write-mcp.u5.20260816';
const ownerSecretAccount = 'mcp_owner_secret';

export function readWriteBridgeOwnerSecret() {
  return execFileSync('security', [
    'find-generic-password',
    '-s', keychainService,
    '-a', ownerSecretAccount,
    '-w',
  ], { encoding: 'utf8' }).trim();
}
