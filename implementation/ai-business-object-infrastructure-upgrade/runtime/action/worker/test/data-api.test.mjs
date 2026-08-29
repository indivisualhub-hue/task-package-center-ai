import assert from 'node:assert/strict';
import test from 'node:test';
import { handleDataApi } from '../src/data-api.mjs';

const env = { ACTION_API_KEY: 'action-test', UNIFIED_API_READ_KEY: 'read-test' };
const auth = { Authorization: 'Bearer action-test', 'Content-Type': 'application/json' };
const fixedNow = () => new Date('2026-08-16T00:00:00.000Z');

function matches(row, filter) {
  if (!filter || !Object.keys(filter).length) return true;
  if (filter.$and) return filter.$and.every((part) => matches(row, part));
  if (filter.$or) return filter.$or.some((part) => matches(row, part));
  return Object.entries(filter).every(([field, expected]) => {
    if (expected && typeof expected === 'object') {
      if (expected.$lt !== undefined) return row[field] < expected.$lt;
      if (expected.$gt !== undefined) return row[field] > expected.$gt;
    }
    return row[field] === expected;
  });
}

function sortRows(rows, sort) {
  const parts = String(sort).split(',');
  return [...rows].sort((left, right) => {
    for (const part of parts) {
      const descending = part.startsWith('-');
      const field = part.replace(/^-/, '');
      if (left[field] === right[field]) continue;
      const order = left[field] < right[field] ? -1 : 1;
      return descending ? -order : order;
    }
    return 0;
  });
}

function fakeAdapter(rows) {
  return {
    registry: { version: 'registry-test-v1', get: () => ({ relations: {} }) },
    manifest: () => ({ object_count: 1, objects: { projects: { fields: ['id', 'name', 'updatedAt'] } } }),
    list: async (_type, options) => {
      const filtered = rows.filter((row) => matches(row, options.filterOverride));
      const sorted = sortRows(filtered, options.sort);
      return { items: sorted.slice(0, options.pageSize), total: sorted.length, page: 1, pageSize: options.pageSize };
    },
    exact: async (type, id) => ({ object_type: type, record: rows.find((row) => row.id === Number(id)) }),
    create: async (type, key, values) => ({ verified: true, operation: 'create', object_type: type, operation_key: key, record: { id: 900, ...values }, audit: { id: 901, result: 'success' } }),
    update: async (type, id, key, changes, expectedUpdatedAt) => ({ verified: true, operation: 'update', object_type: type, operation_key: key, expected_updated_at: expectedUpdatedAt, record: { id: Number(id), ...changes }, audit: { id: 902, result: 'success' } }),
    delete: async (type, id, key, expectedUpdatedAt) => ({ verified: true, operation: 'delete', object_type: type, operation_key: key, expected_updated_at: expectedUpdatedAt, deleted: true, before: { id: Number(id) }, audit: { id: 903, result: 'success' }, receipt: { status: 'committed', deleted: true } }),
  };
}

function jsonAtUtf8Bytes(seed, target, character = 'x') {
  const unitBytes = new TextEncoder().encode(character).byteLength;
  const base = { ...seed, padding: '' };
  const baseBytes = new TextEncoder().encode(JSON.stringify(base)).byteLength;
  assert.ok(target >= baseBytes);
  const repeats = Math.floor((target - baseBytes) / unitBytes);
  const padded = { ...seed, padding: character.repeat(repeats) };
  const remainder = target - new TextEncoder().encode(JSON.stringify(padded)).byteLength;
  assert.ok(remainder >= 0);
  const text = JSON.stringify({ ...seed, padding: `${padded.padding}${'x'.repeat(remainder)}` });
  assert.equal(new TextEncoder().encode(text).byteLength, target);
  return text;
}

async function call(path, { method = 'GET', body, headers = auth, adapter } = {}) {
  return handleDataApi(new Request(`https://worker.example${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env, {
    makeAdapter: async () => adapter,
    now: fixedNow,
    requestIdFactory: () => 'generated-request-001',
  });
}

test('unified data responses keep request id, versions and structured errors', async () => {
  const adapter = fakeAdapter([]);
  const unauthorized = await call('/v2/data/manifest', { headers: {}, adapter });
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(unauthorized.value.error, {
    code: 'unauthorized',
    message: 'unauthorized',
    http_status: 401,
    retryable: false,
    request_id: 'generated-request-001',
  });

  const accepted = await handleDataApi(new Request('https://worker.example/v2/data/manifest', {
    headers: { Authorization: 'Bearer action-test', 'X-Request-ID': 'caller-request-001' },
  }), env, { makeAdapter: async () => adapter, now: fixedNow });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.value.api_version, 'v2');
  assert.equal(accepted.value.service_version, '0.5.2');
  assert.equal(accepted.value.registry_version, 'registry-test-v1');
  assert.equal(accepted.value.request_id, 'caller-request-001');
  assert.equal(accepted.value.generated_at, '2026-08-16T00:00:00.000Z');

  const readOnly = await handleDataApi(new Request('https://worker.example/v2/data/manifest', {
    headers: { Authorization: 'Bearer read-test' },
  }), env, { makeAdapter: async () => adapter, now: fixedNow, requestIdFactory: () => 'read-request-001' });
  assert.equal(readOnly.status, 200);

  const deniedWrite = await handleDataApi(new Request('https://worker.example/v2/data/objects', {
    method: 'POST', headers: { Authorization: 'Bearer read-test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ object_type: 'projects', operation_key: 'read-key-write-001', values: { name: 'Denied' } }),
  }), env, { makeAdapter: async () => adapter, now: fixedNow, requestIdFactory: () => 'read-write-request-001' });
  assert.equal(deniedWrite.status, 403);
  assert.equal(deniedWrite.value.error.code, 'insufficient_scope');
});

test('unified data body guard uses the approved 1MiB UTF-8 limit before any over-limit write dispatch', async () => {
  const calls = [];
  const adapter = fakeAdapter([]);
  adapter.create = async (...args) => {
    calls.push(args);
    throw Object.assign(new Error('field_not_allowed'), { status: 403 });
  };
  const seed = { object_type: 'projects', operation_key: 'capacity.data.body.001', values: { name: 'capacity parser probe' } };
  const atAsciiLimit = await handleDataApi(new Request('https://worker.example/v2/data/objects', {
    method: 'POST', headers: auth, body: jsonAtUtf8Bytes(seed, 1024 * 1024, 'a'),
  }), env, { makeAdapter: async () => adapter, now: fixedNow, requestIdFactory: () => 'capacity-body-ascii-001' });
  assert.equal(atAsciiLimit.status, 403);
  const atCjkLimit = await handleDataApi(new Request('https://worker.example/v2/data/objects', {
    method: 'POST', headers: auth, body: jsonAtUtf8Bytes({ ...seed, operation_key: 'capacity.data.body.002' }, 1024 * 1024, '中'),
  }), env, { makeAdapter: async () => adapter, now: fixedNow, requestIdFactory: () => 'capacity-body-cjk-001' });
  assert.equal(atCjkLimit.status, 403);
  assert.equal(calls.length, 2);
  const aboveLimit = await handleDataApi(new Request('https://worker.example/v2/data/objects', {
    method: 'POST', headers: auth, body: jsonAtUtf8Bytes({ ...seed, operation_key: 'capacity.data.body.003' }, (1024 * 1024) + 1, '中'),
  }), env, { makeAdapter: async () => adapter, now: fixedNow, requestIdFactory: () => 'capacity-body-over-001' });
  assert.equal(aboveLimit.status, 413);
  assert.equal(aboveLimit.value.error.code, 'request_too_large');
  assert.equal(calls.length, 2);
});

test('cursor pagination is stable across a newer insert and rejects context drift', async () => {
  const rows = Array.from({ length: 51 }, (_, index) => {
    const id = index + 1;
    return { id, name: `Project ${id}`, updatedAt: `2026-08-15T00:00:${String(id).padStart(2, '0')}.000Z` };
  });
  const adapter = fakeAdapter(rows);
  const first = await call('/v2/data/objects?object_type=projects&page_size=50', { adapter });
  assert.equal(first.status, 200);
  assert.equal(first.value.data.items.length, 50);
  assert.equal(first.value.data.has_more, true);
  assert.ok(first.value.data.next_cursor);
  const firstIds = new Set(first.value.data.items.map((row) => row.id));

  rows.push({ id: 52, name: 'Inserted later', updatedAt: '2026-08-16T00:00:00.000Z' });
  const second = await call(`/v2/data/objects?object_type=projects&page_size=50&cursor=${first.value.data.next_cursor}`, { adapter });
  assert.equal(second.status, 200);
  assert.deepEqual(second.value.data.items.map((row) => row.id), [1]);
  assert.equal(second.value.data.items.some((row) => firstIds.has(row.id)), false);
  assert.equal(second.value.data.items.some((row) => row.id === 52), false);
  assert.equal(second.value.data.has_more, false);

  const mismatch = await call(`/v2/data/objects?object_type=projects&page_size=49&cursor=${first.value.data.next_cursor}`, { adapter });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.value.error.code, 'cursor_context_mismatch');
  const invalidSize = await call('/v2/data/objects?object_type=projects&page_size=51', { adapter });
  assert.equal(invalidSize.status, 400);
  assert.equal(invalidSize.value.error.code, 'invalid_page_size');

  const legacyPage = await call('/v2/data/objects?object_type=projects&page=2&page_size=50', { adapter });
  assert.equal(legacyPage.status, 200);
  assert.equal(legacyPage.value.data.page, 2);
  const mixedPagination = await call(`/v2/data/objects?object_type=projects&page=2&page_size=50&cursor=${first.value.data.next_cursor}`, { adapter });
  assert.equal(mixedPagination.status, 400);
  assert.equal(mixedPagination.value.error.code, 'cursor_with_page_not_allowed');
});

test('native JSON create/update/delete aliases preserve write keys and consequential receipts', async () => {
  const adapter = fakeAdapter([]);
  const created = await call('/v2/data/objects', {
    method: 'POST',
    adapter,
    body: { object_type: 'projects', operation_key: 'create-project-001', values: { name: 'Created' } },
  });
  assert.equal(created.status, 200);
  assert.equal(created.value.data.verified, true);
  assert.equal(created.value.data.operation_key, 'create-project-001');
  assert.equal(created.value.data.record.id, 900);
  assert.equal(created.value.data.audit.result, 'success');

  const updated = await call('/v2/data/objects/projects/900', {
    method: 'PATCH',
    adapter,
    body: { operation_key: 'update-project-001', expected_updated_at: '2026-08-15T00:00:00.000Z', changes: { name: 'Updated' } },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.value.data.expected_updated_at, '2026-08-15T00:00:00.000Z');

  const deleted = await call('/v2/data/objects/projects/900', {
    method: 'DELETE', adapter,
    body: { operation_key: 'delete-project-001', expected_updated_at: '2026-08-15T00:00:00.000Z' },
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.value.data.deleted, true);
  assert.equal(deleted.value.data.receipt.status, 'committed');
});

test('retryable dependency errors stay structured and do not become success', async () => {
  const adapter = fakeAdapter([]);
  adapter.list = async () => { throw Object.assign(new Error('upstream_unavailable'), { status: 502 }); };
  const result = await call('/v2/data/objects?object_type=projects', { adapter });
  assert.equal(result.status, 502);
  assert.equal(result.value.error.code, 'upstream_unavailable');
  assert.equal(result.value.error.retryable, true);
  assert.equal(result.value.error.request_id, 'generated-request-001');
});
