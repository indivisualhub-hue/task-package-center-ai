import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const apiBase = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
const proxy = 'http://127.0.0.1:6789';
const keychainService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';

function keychain(account) {
  return execFileSync('security', [
    'find-generic-password', '-s', keychainService, '-a', account, '-w',
  ], { encoding: 'utf8' }).trim();
}

const readKey = keychain('unified_api_read_key');
const writeKey = keychain('action_api_key');
assert.ok(readKey.length >= 32);
assert.ok(writeKey.length >= 32);
assert.notEqual(readKey, writeKey);

function request(path, { method = 'GET', body, key = readKey, query = {} } = {}) {
  const url = new URL(path, apiBase);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, String(value));
  const output = execFileSync('curl', [
    '--silent', '--show-error', '--max-time', '45', '--proxy', proxy,
    '--request', method,
    '--header', 'Accept: application/json',
    '--header', `Authorization: Bearer ${key}`,
    ...(body === undefined ? [] : [
      '--header', 'Content-Type: application/json', '--data-binary', JSON.stringify(body),
    ]),
    '--write-out', '\n%{http_code}', url.toString(),
  ], { encoding: 'utf8', maxBuffer: 5_000_000 });
  const split = output.lastIndexOf('\n');
  const status = Number(output.slice(split + 1));
  const payload = JSON.parse(output.slice(0, split));
  assert.equal(status, 200, `${method} ${path} returned ${status}: ${JSON.stringify(payload)}`);
  return payload;
}

function exactName(name) {
  return request('/v2/data/objects', {
    query: {
      object_type: 'projects',
      filters_json: JSON.stringify({ name }),
      sort: 'id',
      page: 1,
      page_size: 50,
    },
  }).data;
}

const [mode, name, id, operationKey] = process.argv.slice(2);
assert.ok(['precheck', 'verify', 'cleanup'].includes(mode), 'invalid mode');
assert.ok(name?.startsWith('[U5_SYNTH][AUTO_CLEAN] '), 'invalid synthetic name');

if (mode === 'precheck') {
  const matches = exactName(name);
  console.log(JSON.stringify({ result: 'PASS', mode, name, total: matches.total, ids: matches.items.map((item) => item.id) }, null, 2));
} else {
  assert.match(String(id), /^\d+$/, 'invalid id');
  const before = request(`/v2/data/objects/projects/${id}`).data.record;
  const matchesBefore = exactName(name);
  assert.equal(Number(before.id), Number(id));
  assert.equal(before.name, name);
  assert.equal(matchesBefore.total, 1);

  if (mode === 'verify') {
    console.log(JSON.stringify({
      result: 'PASS', mode, name, total: matchesBefore.total,
      record: { id: before.id, name: before.name, status: before.status, description: before.description, updatedAt: before.updatedAt },
    }, null, 2));
  } else {
    assert.match(operationKey ?? '', /^u5\.gpt\.cleanup\./, 'invalid cleanup operation key');
    const cleanedDescription = `[AUTO_CLEANED][RETAINED_FOR_AUDIT] U5 ChatGPT synthetic project ${name.slice('[U5_SYNTH][AUTO_CLEAN] '.length)}`;
    const cleanup = request(`/v2/data/objects/projects/${id}`, {
      method: 'PATCH',
      key: writeKey,
      body: {
        operation_key: operationKey,
        expected_updated_at: before.updatedAt,
        changes: { status: 'draft', description: cleanedDescription },
      },
    }).data;
    const after = request(`/v2/data/objects/projects/${id}`).data.record;
    assert.equal(after.status, 'draft');
    assert.equal(after.description, cleanedDescription);
    console.log(JSON.stringify({
      result: 'PASS', mode, replayed: cleanup.replayed, verified: cleanup.verified,
      record: { id: after.id, name: after.name, status: after.status, description: after.description, updatedAt: after.updatedAt },
      receipt: { status: cleanup.receipt.status, operation_key: cleanup.receipt.operation_key },
      audit: { id: cleanup.audit.id, result: cleanup.audit.result },
    }, null, 2));
  }
}
