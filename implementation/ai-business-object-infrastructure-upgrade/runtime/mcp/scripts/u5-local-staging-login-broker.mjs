import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';

const keychainService = 'com.indivisual.nocobase.staging.20260809';
const keychain = (account) => execFileSync('security', [
  'find-generic-password', '-s', keychainService, '-a', account, '-w',
], { encoding: 'utf8' }).trim();

const credentials = {
  account: keychain('admin_username'),
  password: keychain('admin_password'),
};

if (!credentials.account || !credentials.password) throw new Error('staging_credentials_missing');

const server = createServer((request, response) => {
  if (request.method !== 'GET' || request.url !== '/credentials') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(credentials), () => server.close());
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  console.log(JSON.stringify({ result: 'READY', host: '127.0.0.1', port: address.port, secretValuesRecorded: false }));
});

setTimeout(() => server.close(), 60_000).unref();
