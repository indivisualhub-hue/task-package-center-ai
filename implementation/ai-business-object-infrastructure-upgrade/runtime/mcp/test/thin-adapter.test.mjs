import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MCP_VERSION } from '../src/version.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const runtimeRoot = join(here, '..');
const srcRoot = join(runtimeRoot, 'src');

test('production MCP source exposes only the six retained API tools with no database client, registry copy or string truncation', () => {
  const files = readdirSync(srcRoot).filter((name) => name.endsWith('.mjs')).sort();
  assert.equal(files.includes('nocobase.mjs'), false);
  assert.equal(files.includes('runtime-registry.mjs'), false);
  const source = files.map((name) => readFileSync(join(srcRoot, name), 'utf8')).join('\n');
  for (const forbidden of [
    'NocoBaseReadClient', 'NOCOBASE_', 'runtime-registry', 'collection_name', '/api/', 'zt_v01',
    'MAX_TEXT_LENGTH', '.slice(0, 4000)', '.slice(0, 4_000)',
  ]) assert.equal(source.includes(forbidden), false, `forbidden runtime source: ${forbidden}`);

  const serviceSource = readFileSync(join(srcRoot, 'service.mjs'), 'utf8');
  assert.equal((serviceSource.match(/this\.client\.get\(/g) ?? []).length, 16);
  assert.equal((serviceSource.match(/\/v2\/data\//g) ?? []).length, 13);
  assert.equal((serviceSource.match(/\/v2\/ui\//g) ?? []).length, 3);
  assert.equal(/histogram|isReviewDue|\.filter\(|\.reduce\(|\.sort\(/.test(serviceSource), false);

  const mcpSource = readFileSync(join(srcRoot, 'mcp.mjs'), 'utf8');
  assert.equal((mcpSource.match(/server\.registerTool\(/g) ?? []).length, 6);
});

test('MCP package, lock, server and tool declarations share one version source', () => {
  const packageJson = JSON.parse(readFileSync(join(runtimeRoot, 'package.json'), 'utf8'));
  const packageLock = JSON.parse(readFileSync(join(runtimeRoot, 'package-lock.json'), 'utf8'));
  assert.equal(MCP_VERSION, '0.4.5');
  assert.equal(packageJson.name, 'middle-platform-unified-business-data-mcp');
  assert.equal(packageLock.name, 'middle-platform-unified-business-data-mcp');
  assert.equal(packageJson.version, MCP_VERSION);
  assert.equal(packageLock.version, MCP_VERSION);
  assert.equal(packageLock.packages[''].version, MCP_VERSION);
  assert.equal(readFileSync(join(srcRoot, 'server.mjs'), 'utf8').includes("const VERSION = '"), false);
  assert.equal(readFileSync(join(srcRoot, 'mcp.mjs'), 'utf8').includes("version: '0."), false);
});

test('unified-business start profile is user-facing while write_bridge remains only a compatibility alias', () => {
  const startSource = readFileSync(join(srcRoot, 'start.mjs'), 'utf8');
  const writeServerSource = readFileSync(join(srcRoot, 'write-server.mjs'), 'utf8');
  assert.match(startSource, /requestedProfile === 'unified_business'/);
  assert.match(startSource, /requestedProfile === 'write_bridge'/);
  assert.match(startSource, /profile: unifiedBusiness \? 'unified_business' : 'readonly'/);
  assert.match(writeServerSource, /mode: 'unified_business_data'/);
  assert.doesNotMatch(writeServerSource, /api_thin_write_bridge/);
});
