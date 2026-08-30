import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.mjs';
import { handleDataApi } from '../src/data-api.mjs';
import {
  createRegisteredObject,
  createRuntimeContext,
  deleteRegisteredObject,
  getRegisteredManifest,
  getRegisteredOperationReceipt,
  projectRegisteredRecord,
  projectRegisteredFieldDisplayTitles,
  resolveRegistryEnvironment,
  resolveUpstreamBaseUrl,
  updateRegisteredObject,
} from '../src/v2.mjs';
import { ORDINARY_TEXT_CONTRACT, normalizeOrdinaryText } from '../src/text-policy.mjs';

const env = { ACTION_API_KEY: 'action-test', NOCOBASE_API_KEY: 'nocobase-test' };
const originalFetch = globalThis.fetch;

test('formal runtime is the default and an explicit staging override remains available for controlled tests', () => {
  assert.equal(resolveUpstreamBaseUrl().origin, 'https://nocobase-app-production.up.railway.app');
  assert.equal(resolveRegistryEnvironment(), 'production');
  assert.equal(resolveRegistryEnvironment({ REGISTRY_ENVIRONMENT: 'isolated_staging' }), 'isolated_staging');
  assert.throws(() => resolveUpstreamBaseUrl({ NOCOBASE_BASE_URL: 'http://unsafe.example.test' }), /invalid_nocobase_base_url/);
  assert.throws(() => resolveRegistryEnvironment({ REGISTRY_ENVIRONMENT: 'unknown' }), /invalid_registry_environment/);
});

test('ordinary text contract and validator share trim-aware UTF-16 code-unit boundaries', () => {
  const cases = [
    ['ASCII', 'a', 7999, true], ['ASCII', 'a', 8000, true], ['ASCII', 'a', 8001, false],
    ['CJK', '字', 7999, true], ['CJK', '字', 8000, true], ['CJK', '字', 8001, false],
    ['emoji', '😀', 3999, true], ['emoji', '😀', 4000, true], ['emoji+ASCII', '😀'.repeat(4000) + 'a', 8001, false],
  ];
  for (const [label, unit, count, expected] of cases) {
    const input = label === 'emoji+ASCII' ? unit : unit.repeat(count);
    const normalized = normalizeOrdinaryText(` ${input} `);
    assert.equal(normalized !== null, expected, `${label} ${count} UTF-16 code units`);
    if (normalized !== null) assert.equal(normalized.length, input.length);
  }
  assert.equal(normalizeOrdinaryText('   '), null);
  assert.equal(ORDINARY_TEXT_CONTRACT.maximum, 8000);
  assert.equal(ORDINARY_TEXT_CONTRACT.unit, 'JavaScript UTF-16 code units after trim');
  assert.equal(ORDINARY_TEXT_CONTRACT.normalization, 'trim before validation and persistence');
});

test('relation projection preserves a declared stable target key instead of leaking the numeric record id', () => {
  const ctx = {
    registry: {
      get: () => ({
        output_fields: ['id', 'parent_key'],
        relations: { parent: { foreign_key: 'parent_key', target_key: 'stable_key' } },
      }),
    },
  };
  assert.deepEqual(projectRegisteredRecord(ctx, 'child', {
    id: 10,
    parent: { id: 99, stable_key: 'stable-parent-001' },
  }), { id: 10, parent_key: 'stable-parent-001' });
});

test('manifest publishes the validator-owned ordinary text contract without fabricating non-text limits', async () => {
  const ctx = await createRuntimeContext(env);
  const object = getRegisteredManifest(ctx, 'features').objects.features;
  const title = object.field_schema.find((field) => field.name === 'title');
  const description = object.field_schema.find((field) => field.name === 'description');
  const status = object.field_schema.find((field) => field.name === 'status');
  const project = object.field_schema.find((field) => field.name === 'project');
  for (const field of [title, description]) assert.deepEqual(
    { maximum: field.maximum, unit: field.unit, normalization: field.normalization },
    ORDINARY_TEXT_CONTRACT,
  );
  for (const field of [status, project]) assert.equal(Object.hasOwn(field, 'maximum'), false);
});

test('trimmed 8001 ordinary text rejects before upstream create dispatch', async () => {
  const ctx = await createRuntimeContext(env);
  const before = writeCalls.create.get('defaulted_objects') ?? 0;
  await assert.rejects(
    createRegisteredObject(ctx, 'defaulted_objects', 'text-policy-over-limit-001', { name: ` ${'a'.repeat(8001)} ` }),
    (error) => error.status === 400 && error.message === 'invalid_text:name',
  );
  assert.equal(writeCalls.create.get('defaulted_objects') ?? 0, before);
  const created = await createRegisteredObject(ctx, 'defaulted_objects', 'text-policy-trim-001', { name: '  trim persists  ' });
  assert.equal(created.record.name, 'trim persists');
});
let nextId = 1000;
let versionTick = 0;
let duplicateAuditStatus = 422;
let failNextAuditCreateWithoutPersist = false;
let failNextFailureAuditCreateWithoutPersist = false;
let persistNextBusinessCreateResponse = null;
let failNextRelationListCollection = null;
const writeCalls = { create: new Map(), update: new Map(), destroy: new Map() };
const records = {
  projects: new Map([[1, { id: 1, name: 'Project A', description: 'A', status: 'active', createdAt: '2026-08-13T00:00:00.000Z', updatedAt: '2026-08-13T00:00:00.000Z' }], [2, { id: 2, name: 'Project B', description: 'B', status: 'active', createdAt: '2026-08-13T00:00:00.000Z', updatedAt: '2026-08-13T00:00:00.000Z' }]]),
  requirements: new Map([[10, { id: 10, title: 'R', description: 'R', priority: 'high', status: 'approved', project: 1, createdAt: '2026-08-13T00:00:00.000Z', updatedAt: '2026-08-13T00:00:00.000Z' }]]),
  features: new Map(),
  defaulted_objects: new Map(),
  delete_disabled_objects: new Map([[77, { id: 77, name: 'Delete Disabled', createdAt: '2026-08-13T00:00:00.000Z', updatedAt: '2026-08-13T00:00:00.000Z' }]]),
  audit_logs: new Map(),
};

const descriptors = {
  projects: descriptor('projects', 'ai_core_v01_projects', ['id', 'name', 'description', 'status', 'createdAt', 'updatedAt'], ['name', 'description', 'status'], ['name', 'description', 'status'], ['name', 'description', 'status'], {}, { status: ['draft', 'active'] }, ['name', 'description', 'status']),
  requirements: descriptor('requirements', 'ai_se_v01_requirements', ['id', 'title', 'description', 'priority', 'status', 'project', 'createdAt', 'updatedAt'], ['project', 'title', 'description', 'priority', 'status'], ['project', 'title', 'description', 'priority', 'status'], ['title', 'description', 'priority', 'status'], { project: relation('project_id', 'projects', 'ai_core_v01_projects', true) }, { priority: ['low', 'high'], status: ['draft', 'approved'] }, ['title', 'description', 'priority', 'status']),
  features: descriptor('features', 'ai_se_v01_features', ['id', 'title', 'description', 'status', 'project', 'requirement', 'createdAt', 'updatedAt'], ['project', 'requirement', 'title', 'description', 'status'], ['project', 'requirement', 'title', 'description', 'status'], ['title', 'description', 'status'], { project: relation('project_id', 'projects', 'ai_core_v01_projects', true), requirement: relation('requirement_id', 'requirements', 'ai_se_v01_requirements', true, 'SET NULL') }, { status: ['planned', 'designing'] }, ['title', 'description', 'status']),
  defaulted_objects: descriptor('defaulted_objects', 'zt_acceptance_defaulted_objects', ['id', 'name', 'status', 'createdAt', 'updatedAt'], ['name', 'status'], ['name'], ['name', 'status'], {}, { status: ['待开始', '进行中'] }, ['name', 'status']),
  delete_disabled_objects: descriptor('delete_disabled_objects', 'zt_acceptance_delete_disabled_objects', ['id', 'name', 'createdAt', 'updatedAt'], ['name'], ['name'], ['name'], {}, {}, ['name'], 'business_rw', false),
  audit_logs: descriptor('audit_logs', 'ai_pm_v02_task_change_logs', ['id', 'action_key', 'operation_key', 'object_type', 'record_id', 'operation', 'project_id', 'task_id', 'field_name', 'before_snapshot', 'requested_change', 'after_snapshot', 'result', 'approval_mode', 'createdAt', 'updatedAt'], ['action_key', 'operation_key', 'object_type', 'record_id', 'operation', 'project_id', 'task_id', 'field_name', 'before_snapshot', 'requested_change', 'after_snapshot', 'result', 'approval_mode'], ['action_key', 'operation', 'project_id', 'requested_change', 'result', 'approval_mode'], ['action_key', 'operation_key', 'object_type', 'record_id', 'operation', 'field_name', 'result'], {}, { operation: ['create', 'update'], result: ['failed', 'success'], approval_mode: ['native_ask'] }, ['action_key', 'operation_key', 'object_type', 'record_id', 'operation', 'field_name', 'result'], 'audit_readonly'),
};

function relation(foreignKey, targetType, targetCollection, required, onDelete = null) { return { foreign_key: foreignKey, target_type: targetType, target_collection: targetCollection, required, cardinality: 'one', ...(onDelete ? { on_delete: onDelete } : {}) }; }
function descriptor(objectType, collection, logical, writable, required, text, relations, enums, filter, accessProfile = 'business_rw', deleteAllowed = accessProfile === 'business_rw') {
  const output = [...logical.filter((name) => !relations[name]), ...Object.values(relations).map((value) => value.foreign_key)];
  return { objectType, collection, label: objectType, domain: 'test', purpose: 'test', accessProfile, deleteAllowed, titleField: logical.includes('name') ? 'name' : logical.includes('title') ? 'title' : null, logical_fields: logical, output_fields: [...new Set(output)], writable_fields: writable, required_create: required, nullable_fields: ['task_id', 'field_name', 'before_snapshot', 'after_snapshot'], text_fields: text, filter_fields: [...new Set([...filter, ...Object.keys(relations)])], sort_fields: logical.filter((name) => !relations[name]), date_fields: [], integer_fields: [], enums, relations, fields: logical.map((name) => ({ name, type: 'string', writable: writable.includes(name), unique: name === 'action_key' || name === 'name' || name === 'title', default: objectType === 'defaulted_objects' && name === 'status' ? '待开始' : null, relation: relations[name] ?? null })) };
}
const registryRows = Object.values(descriptors).map((entry, index) => ({ id: index + 1, object_type: entry.objectType, collection_name: entry.collection, zh_name: entry.label, domain: entry.domain, purpose: entry.purpose, business_object: true, access_profile: entry.accessProfile, title_field: entry.titleField, schema_json: JSON.stringify(entry), queryable: true, exact_readable: true, create_allowed: entry.accessProfile === 'business_rw', update_allowed: entry.accessProfile === 'business_rw', delete_allowed: entry.deleteAllowed === true, sensitive_level: 'bounded_business', environment: 'isolated_staging', registry_version: 'bo-registry-test-v1', synced_at: '2026-08-13T00:00:00.000Z', active: true }));
const byCollection = Object.fromEntries(Object.values(descriptors).map((entry) => [entry.collection, entry.objectType]));

function result(data, status = 200, meta) { return new Response(JSON.stringify({ data, ...(meta ? { meta } : {}) }), { status, headers: { 'Content-Type': 'application/json' } }); }
function matches(row, filter) {
  if (!filter || !Object.keys(filter).length) return true;
  if (filter.$and) return filter.$and.every((part) => matches(row, part));
  if (filter.$or) return filter.$or.some((part) => matches(row, part));
  return Object.entries(filter).every(([key, value]) => {
    if (value && value.$includes !== undefined) return String(row[key] ?? '').includes(String(value.$includes));
    if (value && value.$lt !== undefined) return row[key] < value.$lt;
    if (value && value.$gt !== undefined) return row[key] > value.$gt;
    return row[key] === value;
  });
}
function sortRows(rows, raw) {
  const parts = String(raw || 'id').split(',');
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
function flatten(type, row) { return Object.fromEntries(Object.entries(row).map(([key, value]) => [descriptors[type].relations[key]?.foreign_key ?? key, value])); }
function output(type, row) { const copy = { ...row }; for (const name of Object.keys(descriptors[type].relations)) if (copy[name] !== undefined) copy[name] = { id: copy[name] }; return copy; }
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

test.before(() => {
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const collection = url.pathname.match(/^\/api\/([^:]+):/)?.[1];
    if (collection === 'zt_ai_business_object_registry_v01') return result(registryRows, 200, { count: registryRows.length });
    const type = byCollection[collection];
    if (!type) return result(null, 403);
    const action = url.pathname.split(':')[1].split('/')[0];
    const id = Number(url.searchParams.get('filterByTk') ?? url.pathname.split('/').pop());
    if (action === 'list') {
      if (failNextRelationListCollection === collection) { failNextRelationListCollection = null; return result(null, 500); }
      const filter = url.searchParams.get('filter') ? JSON.parse(url.searchParams.get('filter')) : {};
      const values = sortRows([...records[type].values()].filter((row) => matches(flatten(type, row), filter)), url.searchParams.get('sort')).map((row) => output(type, row));
      const page = Number(url.searchParams.get('page') || 1);
      const pageSize = Number(url.searchParams.get('pageSize') || 20);
      return result(values.slice((page - 1) * pageSize, page * pageSize), 200, { count: values.length });
    }
    if (action === 'get') {
      if (url.searchParams.get('filter')) { const filter = JSON.parse(url.searchParams.get('filter')); const row = [...records[type].values()].find((candidate) => matches(flatten(type, candidate), filter)); return result(row ? output(type, row) : null); }
      const row = records[type].get(id); return row ? result(output(type, row)) : result(null, 404);
    }
    if (action === 'create') {
      const values = JSON.parse(init.body);
      writeCalls.create.set(type, (writeCalls.create.get(type) ?? 0) + 1);
      if (type === 'audit_logs' && failNextAuditCreateWithoutPersist) {
        failNextAuditCreateWithoutPersist = false;
        return result(null, 500);
      }
      if (type === 'audit_logs' && failNextFailureAuditCreateWithoutPersist && String(values.action_key).startsWith('failure:')) {
        failNextFailureAuditCreateWithoutPersist = false;
        return result(null, 500);
      }
      const uniqueFields = descriptors[type].fields.filter((field) => field.unique === true && values[field.name] !== undefined);
      if (uniqueFields.some((field) => [...records[type].values()].some((row) => flatten(type, row)[descriptors[type].relations[field.name]?.foreign_key ?? field.name] === values[field.name]))) {
        return result(null, type === 'audit_logs' ? duplicateAuditStatus : 422);
      }
      const row = { id: nextId++, ...values, createdAt: '2026-08-13T00:00:00.000Z', updatedAt: `2026-08-13T00:00:0${versionTick++}.000Z` };
      records[type].set(row.id, row);
      if (type !== 'audit_logs' && persistNextBusinessCreateResponse) {
        const response = persistNextBusinessCreateResponse;
        persistNextBusinessCreateResponse = null;
        return result(null, response === 'http_500' ? 500 : 200);
      }
      return result({ id: row.id });
    }
    if (action === 'update') {
      writeCalls.update.set(type, (writeCalls.update.get(type) ?? 0) + 1);
      const row = records[type].get(id);
      if (!row) return result(null, 404);
      Object.assign(row, JSON.parse(init.body), { updatedAt: `2026-08-13T00:01:0${versionTick++}.000Z` });
      return result(output(type, row));
    }
    if (action === 'destroy') {
      writeCalls.destroy.set(type, (writeCalls.destroy.get(type) ?? 0) + 1);
      const row = records[type].get(id);
      if (!row) return result(null, 404);
      const referenced = Object.entries(descriptors).some(([candidateType, descriptor]) => [...records[candidateType].values()].some((candidate) => Object.values(descriptor.relations).some((relation) => relation.target_type === type && Number(candidate[Object.keys(descriptor.relations).find((name) => descriptor.relations[name] === relation)]) === id)));
      if (referenced) return result(null, 409);
      records[type].delete(id);
      return result({ id });
    }
    return result(null, 403);
  };
});
test.after(() => { globalThis.fetch = originalFetch; });
const run = (path, init = {}) => worker.fetch(new Request(`https://worker.example${path}`, init), env);
const auth = { Authorization: 'Bearer action-test', 'Content-Type': 'application/json' };

test('schema keeps five legacy operations, adds unified data operations, and remains registry driven', async () => {
  const schema = await (await run('/openapi.json')).json();
  assert.ok(schema.paths['/v2/manifest']);
  assert.ok(schema.paths['/v2/objects']);
  assert.ok(schema.paths['/v2/objects/{objectType}/{recordId}']);
  assert.equal(Object.keys(schema.paths).filter((path) => path.startsWith('/v2/data/')).length, 12);
  assert.equal(schema.paths['/v2/data/operations/{operationKey}'].get.operationId, 'getUnifiedWriteOperationReceipt');
  assert.equal(schema.paths['/v2/ui/pages'].get.operationId, 'listUnifiedFrontendPages');
  assert.equal(schema.paths['/v2/ui/pages/{pageKey}'].get.operationId, 'getUnifiedFrontendPageContract');
  assert.equal(schema.paths['/v2/ui/placements/{objectType}/{recordId}'].get.operationId, 'getUnifiedBusinessObjectPlacement');
  assert.equal(Object.values(schema.paths).some((path) => path.delete), true);
  const manifest = await (await run('/v2/manifest', { headers: auth })).json();
  assert.equal(manifest.objects.projects.delete_allowed, true);
  assert.deepEqual(manifest.objects.projects.actions, ['list', 'get', 'create', 'update', 'delete']);
  assert.equal(manifest.objects.delete_disabled_objects.delete_allowed, false);
  assert.deepEqual(manifest.objects.delete_disabled_objects.actions, ['list', 'get', 'create', 'update']);
  assert.equal(manifest.registry_version, 'bo-registry-test-v1');
  assert.equal(manifest.object_count, 6);
  assert.equal(manifest.objects.defaulted_objects.idempotent_create_supported, true);
  assert.deepEqual(manifest.objects.defaulted_objects.create_identity_fields, ['name']);
  assert.equal(manifest.objects.audit_logs.idempotent_create_supported, false);
  assert.deepEqual(manifest.objects.audit_logs.actions, ['list', 'get']);
});

test('delete-disabled business_rw objects fail closed before destroy while enabled objects retain delete', async () => {
  const disabledBefore = writeCalls.destroy.get('delete_disabled_objects') ?? 0;
  const disabled = await run('/v2/objects/delete_disabled_objects/77', {
    method: 'DELETE',
    headers: auth,
    body: JSON.stringify({ operation_key: 'delete-disabled-preflight-001', expected_updated_at: records.delete_disabled_objects.get(77).updatedAt }),
  });
  assert.equal(disabled.status, 403);
  assert.equal((await disabled.json()).error, 'object_type_not_deletable');
  assert.equal((writeCalls.destroy.get('delete_disabled_objects') ?? 0) - disabledBefore, 0);

  const ctx = await createRuntimeContext(env);
  const enabled = await createRegisteredObject(ctx, 'defaulted_objects', 'delete-enabled-create-001', { name: 'Delete Enabled' });
  const enabledBefore = writeCalls.destroy.get('defaulted_objects') ?? 0;
  const deleted = await deleteRegisteredObject(ctx, 'defaulted_objects', enabled.record.id, 'delete-enabled-delete-001', enabled.record.updatedAt);
  assert.equal(deleted.receipt.status, 'committed');
  assert.equal((writeCalls.destroy.get('defaulted_objects') ?? 0) - enabledBefore, 1);
});

test('generic relation preflight blocks CASCADE and SET NULL references before destroy, and fails closed on query errors', async () => {
  const ctx = await createRuntimeContext(env);
  const cascadeKey = 'delete-cascade-relation-001';
  const cascadeBefore = writeCalls.destroy.get('projects') ?? 0;
  await assert.rejects(
    () => deleteRegisteredObject(ctx, 'projects', 1, cascadeKey, records.projects.get(1).updatedAt),
    (error) => error.status === 409 && error.message === 'delete_relation_constraint' && error.retryable === false,
  );
  assert.equal((writeCalls.destroy.get('projects') ?? 0) - cascadeBefore, 0);
  const cascadeReceipt = await getRegisteredOperationReceipt(ctx, cascadeKey);
  assert.equal(cascadeReceipt.status, 'failed');
  assert.equal(cascadeReceipt.error.code, 'delete_relation_constraint');
  assert.equal(cascadeReceipt.retryable, false);

  records.features.set(88, { id: 88, project: 1, requirement: 10, title: 'SET NULL dependent', description: 'Fixture', status: 'planned', createdAt: '2026-08-13T00:00:00.000Z', updatedAt: '2026-08-13T00:00:00.000Z' });
  try {
    assert.equal(ctx.registry.get('features').relations.requirement.on_delete, 'SET NULL');
    const setNullKey = 'delete-set-null-relation-001';
    const setNullBefore = writeCalls.destroy.get('requirements') ?? 0;
    await assert.rejects(
      () => deleteRegisteredObject(ctx, 'requirements', 10, setNullKey, records.requirements.get(10).updatedAt),
      (error) => error.status === 409 && error.message === 'delete_relation_constraint' && error.retryable === false,
    );
    assert.equal((writeCalls.destroy.get('requirements') ?? 0) - setNullBefore, 0);
    const setNullReceipt = await getRegisteredOperationReceipt(ctx, setNullKey);
    assert.equal(setNullReceipt.status, 'failed');
    assert.equal(setNullReceipt.error.code, 'delete_relation_constraint');
    assert.equal(setNullReceipt.retryable, false);
  } finally {
    records.features.delete(88);
  }

  const unreferenced = await createRegisteredObject(ctx, 'defaulted_objects', 'delete-unreferenced-create-001', { name: 'Unreferenced delete target' });
  const unreferencedBefore = writeCalls.destroy.get('defaulted_objects') ?? 0;
  const unreferencedDeleted = await deleteRegisteredObject(ctx, 'defaulted_objects', unreferenced.record.id, 'delete-unreferenced-commit-001', unreferenced.record.updatedAt);
  assert.equal(unreferencedDeleted.receipt.status, 'committed');
  assert.equal((writeCalls.destroy.get('defaulted_objects') ?? 0) - unreferencedBefore, 1);

  const queryFailureKey = 'delete-relation-query-failure-001';
  const queryFailureBefore = writeCalls.destroy.get('projects') ?? 0;
  failNextRelationListCollection = 'ai_se_v01_features';
  try {
    await assert.rejects(
      () => deleteRegisteredObject(ctx, 'projects', 2, queryFailureKey, records.projects.get(2).updatedAt),
      (error) => error.status === 409 && error.message === 'delete_relation_preflight_failed' && error.retryable === false,
    );
    assert.equal((writeCalls.destroy.get('projects') ?? 0) - queryFailureBefore, 0);
    const queryFailureReceipt = await getRegisteredOperationReceipt(ctx, queryFailureKey);
    assert.equal(queryFailureReceipt.status, 'failed');
    assert.equal(queryFailureReceipt.error.code, 'delete_relation_preflight_failed');
    assert.equal(queryFailureReceipt.retryable, false);
  } finally {
    failNextRelationListCollection = null;
  }
});

test('UI display metadata projection exposes only registered collections and fields', () => {
  const registry = { entries: Object.values(descriptors) };
  const projected = projectRegisteredFieldDisplayTitles(registry, {
    data: [
      {
        name: 'ai_core_v01_projects',
        fields: [
          { name: 'name', uiSchema: { title: '项目名称', description: 'not projected' }, validation: { secret: 'not projected' } },
          { name: 'owner_secret', uiSchema: { title: 'Owner secret' } },
        ],
      },
      { name: 'users', fields: [{ name: 'password', uiSchema: { title: 'Password' } }] },
    ],
  });
  assert.deepEqual(projected, { ai_core_v01_projects: { name: '项目名称' } });
  assert.equal(JSON.stringify(projected).includes('secret'), false);
  assert.equal(JSON.stringify(projected).includes('users'), false);
});

test('lists and gets runtime-registered objects', async () => {
  const list = await (await run('/v2/objects?object_type=projects&page_size=10', { headers: auth })).json();
  assert.equal(list.total, 2);
  const defaultPage = await (await run('/v2/objects?object_type=projects', { headers: auth })).json();
  assert.equal(defaultPage.page_size, 20);
  const exact = await (await run('/v2/objects/projects/1', { headers: auth })).json();
  assert.equal(exact.record.name, 'Project A');
});

test('unified data routes use the real runtime adapter and keep legacy routes intact', async () => {
  const manifestResponse = await run('/v2/data/manifest', { headers: { Authorization: 'Bearer action-test', 'X-Request-ID': 'worker-data-request-001' } });
  assert.equal(manifestResponse.status, 200);
  const manifest = await manifestResponse.json();
  assert.equal(manifest.request_id, 'worker-data-request-001');
  assert.equal(manifest.registry_version, 'bo-registry-test-v1');
  assert.equal(manifest.data.object_count, 6);

  const listedResponse = await run('/v2/data/objects?object_type=projects&page_size=1', { headers: auth });
  assert.equal(listedResponse.status, 200);
  const listed = await listedResponse.json();
  assert.equal(listed.data.items.length, 1);
  assert.equal(listed.data.total, 2);
  assert.equal(listed.data.has_more, true);
  assert.ok(listed.data.next_cursor);

  const legacy = await (await run('/v2/objects?object_type=projects&page_size=10', { headers: auth })).json();
  assert.equal(legacy.total, 2);
  assert.equal(legacy.items.length, 2);
});

test('create applies writable manifest defaults without adding them to required_create', async () => {
  const response = await run('/v2/objects', { method: 'POST', headers: auth, body: JSON.stringify({ object_type: 'defaulted_objects', operation_key: 'v4-default-create-001', values_json: JSON.stringify({ name: 'Defaulted object' }) }) });
  assert.equal(response.status, 200);
  const created = await response.json();
  assert.equal(created.record.status, '待开始');
  assert.match(created.audit.requested_change, /"status":"待开始"/);
});

test('OpenAPI publishes the exact operation key character contract', async () => {
  const schema = await (await run('/openapi.json')).json();
  const createKey = schema.paths['/v2/objects'].post.requestBody.content['application/json'].schema.properties.operation_key;
  const updateKey = schema.paths['/v2/objects/{objectType}/{recordId}'].patch.requestBody.content['application/json'].schema.properties.operation_key;
  assert.equal(createKey.pattern, '^[A-Za-z0-9._:-]+$');
  assert.equal(updateKey.pattern, createKey.pattern);
  assert.match(createKey.description, /Do not use spaces or plus signs/);

  const invalid = await run('/v2/objects', { method: 'POST', headers: auth, body: JSON.stringify({ object_type: 'defaulted_objects', operation_key: 'invalid+operation+key', values_json: JSON.stringify({ name: 'Must not be created' }) }) });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, 'invalid_operation_key');
});

test('legacy v2 request bodies use the same 1MiB UTF-8 transport guard', async () => {
  const seed = {
    object_type: 'projects', operation_key: 'capacity.legacy.body.001',
    values_json: JSON.stringify({ unsupported_field: 'parser-only probe' }),
  };
  const writesBefore = writeCalls.create.get('projects') ?? 0;
  const atLimit = await run('/v2/objects', {
    method: 'POST', headers: auth, body: jsonAtUtf8Bytes(seed, 1024 * 1024, '中'),
  });
  assert.equal(atLimit.status, 403);
  const aboveLimit = await run('/v2/objects', {
    method: 'POST', headers: auth, body: jsonAtUtf8Bytes({ ...seed, operation_key: 'capacity.legacy.body.002' }, (1024 * 1024) + 1, '中'),
  });
  assert.equal(aboveLimit.status, 413);
  assert.equal((await aboveLimit.json()).error, 'request_too_large');
  assert.equal(writeCalls.create.get('projects') ?? 0, writesBefore);
});

test('generic create/update verifies relations, audit and optimistic concurrency', async () => {
  const create = await run('/v2/objects', { method: 'POST', headers: auth, body: JSON.stringify({ object_type: 'features', operation_key: 'v4-create-feature-001', values_json: JSON.stringify({ project: 1, requirement: 10, title: 'Feature A', description: 'Synthetic', status: 'planned' }) }) });
  assert.equal(create.status, 200); const created = await create.json();
  assert.equal(created.record.project_id, 1); assert.equal(created.audit.result, 'success');
  const stale = await run(`/v2/objects/features/${created.record.id}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ operation_key: 'v4-stale-feature-001', expected_updated_at: '2020-01-01T00:00:00.000Z', changes_json: JSON.stringify({ status: 'designing' }) }) });
  assert.equal(stale.status, 409);
  const update = await run(`/v2/objects/features/${created.record.id}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ operation_key: 'v4-update-feature-001', expected_updated_at: created.record.updatedAt, changes_json: JSON.stringify({ status: 'designing' }) }) });
  assert.equal(update.status, 200); const updated = await update.json(); assert.equal(updated.record.status, 'designing'); assert.equal(updated.audit.operation, 'update');
  assert.equal(updated.audit.operation_key, 'v4-update-feature-001');
  assert.equal(updated.audit.object_type, 'features');
  assert.equal(updated.audit.record_id, String(created.record.id));
  const auditQuery = await (await run(`/v2/objects?object_type=audit_logs&filters_json=${encodeURIComponent(JSON.stringify({ object_type: 'features', record_id: String(created.record.id) }))}`, { headers: auth })).json();
  assert.ok(auditQuery.items.length >= 2);
});

test('one generic delete path covers manifest business objects, retained receipts, stale/conflict and relation constraints', async () => {
  const ctx = await createRuntimeContext(env);
  const createCases = [
    ['projects', { name: 'U1 Project', description: 'U1', status: 'active' }],
    ['requirements', { project: 1, title: 'U1 Requirement', description: 'U1', priority: 'high', status: 'approved' }],
    ['features', { project: 1, requirement: 10, title: 'U1 Feature', description: 'U1', status: 'planned' }],
    ['defaulted_objects', { name: 'U1 Generic Object' }],
  ];
  for (const [type, values] of createCases) {
    const created = await createRegisteredObject(ctx, type, `u1-generic-create-${type}-001`, values, { requestId: `u1-create-${type}` });
    assert.equal(created.operation, 'create');
    assert.equal(ctx.registry.get(type).deleteAllowed, true);
  }
  const target = await createRegisteredObject(ctx, 'defaulted_objects', 'u1-delete-create-001', { name: 'U1 Delete Target' }, { requestId: 'u1-delete-create' });
  const key = 'u1-delete-committed-001';
  const deleted = await deleteRegisteredObject(ctx, 'defaulted_objects', target.record.id, key, target.record.updatedAt, { requestId: 'u1-delete-first' });
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.receipt.status, 'committed');
  assert.equal(deleted.receipt.deleted, true);
  const exactAfterDelete = await run(`/v2/objects/defaulted_objects/${target.record.id}`, { headers: auth });
  assert.equal(exactAfterDelete.status, 404);
  assert.equal((await exactAfterDelete.json()).error, 'record_not_found');
  const receipt = await getRegisteredOperationReceipt(ctx, key);
  assert.equal(receipt.status, 'committed');
  assert.equal(receipt.deleted_record.id, target.record.id);
  const replay = await deleteRegisteredObject(ctx, 'defaulted_objects', target.record.id, key, target.record.updatedAt, { requestId: 'u1-delete-replay' });
  assert.equal(replay.replayed, true);
  await assert.rejects(() => deleteRegisteredObject(ctx, 'defaulted_objects', target.record.id, key, 'different-version', { requestId: 'u1-delete-conflict' }), (error) => error.status === 409 && error.message === 'operation_key_conflict');

  const staleTarget = await createRegisteredObject(ctx, 'defaulted_objects', 'u1-delete-stale-create-001', { name: 'U1 Stale Delete' });
  await assert.rejects(() => deleteRegisteredObject(ctx, 'defaulted_objects', staleTarget.record.id, 'u1-delete-missing-version-001'), (error) => error.status === 400 && error.message === 'expected_updated_at_required');
  await assert.rejects(() => deleteRegisteredObject(ctx, 'defaulted_objects', staleTarget.record.id, 'u1-delete-stale-001', '2020-01-01T00:00:00.000Z'), (error) => error.status === 409 && error.message === 'stale_record_version');
  await assert.rejects(() => deleteRegisteredObject(ctx, 'projects', 1, 'u1-delete-relation-constraint-001', records.projects.get(1).updatedAt), (error) => error.status === 409 && error.message === 'delete_relation_constraint');
  await assert.rejects(() => deleteRegisteredObject(ctx, 'audit_logs', 1, 'u1-audit-delete-forbidden-001', '2026-08-13T00:00:00.000Z'), (error) => error.status === 403 && error.message === 'object_type_not_deletable');
});

test('relations use only manifest fields for set, change and nullable null', async () => {
  const ctx = await createRuntimeContext(env);
  const alternative = await createRegisteredObject(ctx, 'requirements', 'u1-relation-alternative-001', { project: 1, title: 'U1 Alternative Requirement', description: 'U1', priority: 'high', status: 'approved' });
  const feature = await createRegisteredObject(ctx, 'features', 'u1-relation-feature-001', { project: 1, requirement: 10, title: 'U1 Relation Feature', description: 'U1', status: 'planned' });
  const changed = await updateRegisteredObject(ctx, 'features', feature.record.id, 'u1-relation-change-001', { requirement: alternative.record.id }, feature.record.updatedAt);
  assert.equal(changed.record.requirement_id, alternative.record.id);
  const config = ctx.registry.get('features');
  config.nullable_fields.push('requirement');
  try {
    const cleared = await updateRegisteredObject(ctx, 'features', feature.record.id, 'u1-relation-null-001', { requirement: null }, changed.record.updatedAt);
    assert.equal(cleared.record.requirement_id, null);
  } finally { config.nullable_fields.pop(); }
  await assert.rejects(() => updateRegisteredObject(ctx, 'features', feature.record.id, 'u1-relation-missing-001', { requirement: 999999 }, changed.record.updatedAt), (error) => error.status === 404 && error.message === 'record_not_found');
  await assert.rejects(() => updateRegisteredObject(ctx, 'features', feature.record.id, 'u1-relation-nonnullable-001', { requirement: null }, changed.record.updatedAt), (error) => error.status === 400 && error.message === 'field_not_nullable:requirement');
});

test('indeterminate business-write receipt rejects automatic retry and preserves receipt lookup', async () => {
  const ctx = await createRuntimeContext(env);
  const target = await createRegisteredObject(ctx, 'defaulted_objects', 'u1-indeterminate-create-001', { name: 'U1 Indeterminate Target' });
  const key = 'u1-indeterminate-delete-001';
  await assert.rejects(() => deleteRegisteredObject(ctx, 'defaulted_objects', target.record.id, key, target.record.updatedAt, { fault: 'after_business_write:indeterminate' }), (error) => error.status === 409 && error.message === 'operation_indeterminate' && error.retryable === false);
  const receipt = await getRegisteredOperationReceipt(ctx, key);
  assert.equal(receipt.status, 'indeterminate');
  assert.equal(receipt.retryable, false);
  await assert.rejects(() => deleteRegisteredObject(ctx, 'defaulted_objects', target.record.id, key, 'different-version'), (error) => error.status === 409 && error.message === 'operation_key_conflict');
  await assert.rejects(() => deleteRegisteredObject(ctx, 'defaulted_objects', target.record.id, key, target.record.updatedAt), (error) => error.status === 409 && error.message === 'operation_indeterminate' && error.retryable === false);
});

test('twenty concurrent deletes with one key converge to one delete and committed replay', async () => {
  const ctx = await createRuntimeContext(env);
  const target = await createRegisteredObject(ctx, 'defaulted_objects', 'u1-delete-20-create-001', { name: 'U1 Twenty Deletes' });
  const key = 'u1-delete-20-concurrent-001';
  const before = writeCalls.destroy.get('defaulted_objects') ?? 0;
  const settled = await Promise.allSettled(Array.from({ length: 20 }, (_, index) => deleteRegisteredObject(ctx, 'defaulted_objects', target.record.id, key, target.record.updatedAt, {
    requestId: `u1-delete-20-${index}`,
  })));
  assert.ok(settled.some((entry) => entry.status === 'fulfilled'));
  assert.ok(settled.filter((entry) => entry.status === 'rejected').every((entry) => entry.reason.message === 'operation_in_progress'));
  assert.equal((writeCalls.destroy.get('defaulted_objects') ?? 0) - before, 1);
  const replays = await Promise.all(Array.from({ length: 20 }, (_, index) => deleteRegisteredObject(ctx, 'defaulted_objects', target.record.id, key, target.record.updatedAt, { requestId: `u1-delete-replay-${index}` })));
  assert.ok(replays.every((entry) => entry.replayed === true && entry.receipt.status === 'committed' && entry.receipt.deleted === true));
  assert.equal((writeCalls.destroy.get('defaulted_objects') ?? 0) - before, 1);
});

test('unknown type/field, cross-project relation, audit update and delete fail closed', async () => {
  assert.equal((await run('/v2/objects?object_type=users', { headers: auth })).status, 403);
  assert.equal((await run('/v2/objects', { method: 'POST', headers: auth, body: JSON.stringify({ object_type: 'projects', operation_key: 'v4-bad-field-001', values_json: JSON.stringify({ name: 'X', description: 'X', status: 'active', owner: 1 }) }) })).status, 403);
  assert.equal((await run('/v2/objects', { method: 'POST', headers: auth, body: JSON.stringify({ object_type: 'features', operation_key: 'v4-cross-project-001', values_json: JSON.stringify({ project: 2, requirement: 10, title: 'X', description: 'X', status: 'planned' }) }) })).status, 409);
  assert.equal((await run('/v2/objects/audit_logs/1', { method: 'PATCH', headers: auth, body: JSON.stringify({ operation_key: 'v4-audit-update-001', expected_updated_at: '2026-08-13T00:00:00.000Z', changes_json: JSON.stringify({ result: 'failed' }) }) })).status, 403);
  assert.equal((await run('/v2/objects/audit_logs/1', { method: 'DELETE', headers: auth, body: JSON.stringify({ operation_key: 'v4-audit-delete-001', expected_updated_at: '2026-08-13T00:00:00.000Z' }) })).status, 403);
});

test('persistent receipt exposes in-progress and operation_in_progress is a retryable structured 409', async () => {
  let enteredResolve;
  let releaseResolve;
  const entered = new Promise((resolve) => { enteredResolve = resolve; });
  const release = new Promise((resolve) => { releaseResolve = resolve; });
  const operationKey = 'u4-in-progress-receipt-001';
  const first = handleDataApi(new Request('https://worker.example/v2/data/objects', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ object_type: 'defaulted_objects', operation_key: operationKey, values: { name: 'U4 In Progress Receipt' } }),
  }), env, {
    requestIdFactory: () => 'u4-first-request-001',
    ownerTokenFactory: () => 'u4-first-owner-001',
    now: () => new Date('2026-08-16T01:00:00.000Z'),
    fault: async (point) => {
      if (point !== 'after_pending') return;
      enteredResolve();
      await release;
    },
  });
  await entered;
  const receiptResponse = await run(`/v2/data/operations/${operationKey}`, { headers: auth });
  assert.equal(receiptResponse.status, 200);
  const receipt = await receiptResponse.json();
  assert.equal(receipt.data.status, 'in_progress');
  assert.equal(receipt.data.operation_key, operationKey);
  assert.equal(receipt.data.retryable, true);

  const duplicate = await handleDataApi(new Request('https://worker.example/v2/data/objects', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ object_type: 'defaulted_objects', operation_key: operationKey, values: { name: 'U4 In Progress Receipt' } }),
  }), env, {
    requestIdFactory: () => 'u4-duplicate-request-001',
    ownerTokenFactory: () => 'u4-duplicate-owner-001',
    now: () => new Date('2026-08-16T01:00:00.000Z'),
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.value.error.code, 'operation_in_progress');
  assert.equal(duplicate.value.error.retryable, true);
  releaseResolve();
  const completed = await first;
  assert.equal(completed.status, 200);
  assert.equal(completed.value.data.receipt.status, 'committed');
});

test('twenty concurrent creates with one key converge to one business write and exact committed replay', async () => {
  const ctx = await createRuntimeContext(env);
  const operationKey = 'u4-20-concurrent-create-001';
  const values = { name: 'U4 Twenty Concurrent' };
  const beforeCalls = writeCalls.create.get('defaulted_objects') ?? 0;
  const beforeRecords = records.defaulted_objects.size;
  let token = 0;
  const settled = await Promise.allSettled(Array.from({ length: 20 }, (_, index) => createRegisteredObject(ctx, 'defaulted_objects', operationKey, values, {
    requestId: `u4-concurrent-request-${String(index).padStart(3, '0')}`,
    ownerTokenFactory: () => `u4-concurrent-owner-${token++}`,
    now: () => new Date('2026-08-16T02:00:00.000Z'),
  })));
  const rejected = settled.filter((entry) => entry.status === 'rejected');
  assert.ok(rejected.every((entry) => entry.reason.message === 'operation_in_progress'));
  assert.ok(settled.some((entry) => entry.status === 'fulfilled'));
  assert.equal((writeCalls.create.get('defaulted_objects') ?? 0) - beforeCalls, 1);
  assert.equal(records.defaulted_objects.size - beforeRecords, 1);

  const replays = await Promise.all(Array.from({ length: 20 }, (_, index) => createRegisteredObject(ctx, 'defaulted_objects', operationKey, values, {
    requestId: `u4-replay-request-${String(index).padStart(3, '0')}`,
    now: () => new Date('2026-08-16T02:00:01.000Z'),
  })));
  assert.equal(new Set(replays.map((value) => value.record.id)).size, 1);
  assert.ok(replays.every((value) => value.replayed === true && value.receipt.status === 'committed'));
  assert.equal((writeCalls.create.get('defaulted_objects') ?? 0) - beforeCalls, 1);

  await assert.rejects(
    createRegisteredObject(ctx, 'defaulted_objects', operationKey, { name: 'U4 Different Payload' }, { now: () => new Date('2026-08-16T02:00:02.000Z') }),
    (error) => error.status === 409 && error.message === 'operation_key_conflict',
  );
  await assert.rejects(
    createRegisteredObject(ctx, 'defaulted_objects', 'u4-different-key-same-identity-001', values, {
      requestId: 'u4-different-key-request-001', ownerTokenFactory: () => 'u4-different-key-owner-001', now: () => new Date('2026-08-16T02:00:03.000Z'),
    }),
    (error) => error.status === 409 && error.message === 'operation_identity_conflict',
  );
  assert.equal(records.defaulted_objects.size - beforeRecords, 1);
});

test('create-once audit recovery trusts exact durable state instead of one upstream status', async () => {
  const ctx = await createRuntimeContext(env);
  const values = { name: 'U4 Live Status Drift Identity' };
  const first = await createRegisteredObject(ctx, 'defaulted_objects', 'u4-live-status-first-001', values, {
    requestId: 'u4-live-status-first-request',
  });
  assert.equal(first.verified, true);
  const beforeRecords = records.defaulted_objects.size;

  duplicateAuditStatus = 500;
  try {
    await assert.rejects(
      createRegisteredObject(ctx, 'defaulted_objects', 'u4-live-status-second-001', values, {
        requestId: 'u4-live-status-second-request',
      }),
      (error) => error.status === 409 && error.message === 'operation_identity_conflict',
    );
  } finally {
    duplicateAuditStatus = 422;
  }
  assert.equal(records.defaulted_objects.size, beforeRecords);
  const receipt = await getRegisteredOperationReceipt(ctx, 'u4-live-status-second-001');
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.error.code, 'operation_identity_conflict');
  assert.equal(receipt.retryable, false);

  failNextAuditCreateWithoutPersist = true;
  await assert.rejects(
    createRegisteredObject(ctx, 'defaulted_objects', 'u4-live-status-absent-001', { name: 'U4 Absent Audit Failure' }, {
      requestId: 'u4-live-status-absent-request',
    }),
    (error) => error.status === 502 && error.message === 'upstream_request_failed',
  );
  assert.equal(records.defaulted_objects.size, beforeRecords);
});

test('different update keys cannot both consume the same expected record version', async () => {
  const ctx = await createRuntimeContext(env);
  const created = await createRegisteredObject(ctx, 'features', 'u4-version-create-001', { project: 1, requirement: 10, title: 'U4 Version Lock Feature', description: 'Before', status: 'planned' }, {
    requestId: 'u4-version-create-request', now: () => new Date('2026-08-16T03:00:00.000Z'),
  });
  const expected = created.record.updatedAt;
  const beforeCalls = writeCalls.update.get('features') ?? 0;
  let token = 0;
  const settled = await Promise.allSettled([
    updateRegisteredObject(ctx, 'features', created.record.id, 'u4-version-update-a-001', { description: 'Winner A' }, expected, { requestId: 'u4-version-a-request', ownerTokenFactory: () => `u4-version-owner-${token++}`, now: () => new Date('2026-08-16T03:01:00.000Z') }),
    updateRegisteredObject(ctx, 'features', created.record.id, 'u4-version-update-b-001', { description: 'Winner B' }, expected, { requestId: 'u4-version-b-request', ownerTokenFactory: () => `u4-version-owner-${token++}`, now: () => new Date('2026-08-16T03:01:00.000Z') }),
  ]);
  const successes = settled.filter((entry) => entry.status === 'fulfilled');
  const failures = settled.filter((entry) => entry.status === 'rejected');
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].reason.message, 'stale_record_version');
  assert.equal((writeCalls.update.get('features') ?? 0) - beforeCalls, 1);
  assert.ok(['Winner A', 'Winner B'].includes(records.features.get(created.record.id).description));
});

for (const point of ['after_pending', 'after_business_write', 'after_exact_readback', 'before_success_audit']) {
  test(`create recovers without duplication after injected ${point} failure`, async () => {
    const ctx = await createRuntimeContext(env);
    const operationKey = `u4-fault-${point}-001`;
    const name = `U4 Fault ${point}`;
    const beforeCalls = writeCalls.create.get('defaulted_objects') ?? 0;
    let nowMs = Date.parse('2026-08-16T04:00:00.000Z');
    await assert.rejects(
      createRegisteredObject(ctx, 'defaulted_objects', operationKey, { name }, {
        requestId: `u4-fault-request-${point}`,
        ownerTokenFactory: () => `u4-fault-owner-${point}`,
        now: () => new Date(nowMs), leaseMs: 1_000, fault: point,
      }),
      (error) => error.status === 502 && error.message === `fault_injected_${point}` && error.retryable === true,
    );
    const failed = await getRegisteredOperationReceipt(ctx, operationKey, { now: () => new Date(nowMs) });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error.code, `fault_injected_${point}`);
    assert.equal(failed.retryable, true);

    nowMs += 2_000;
    const recovered = await createRegisteredObject(ctx, 'defaulted_objects', operationKey, { name }, {
      requestId: `u4-recovery-request-${point}`,
      ownerTokenFactory: () => `u4-recovery-owner-${point}`,
      now: () => new Date(nowMs), leaseMs: 1_000,
    });
    assert.equal(recovered.receipt.status, 'committed');
    assert.equal(records.defaulted_objects.size, new Set(records.defaulted_objects.keys()).size);
    assert.equal([...records.defaulted_objects.values()].filter((record) => record.name === name).length, 1);
    assert.equal((writeCalls.create.get('defaulted_objects') ?? 0) - beforeCalls, 1);
  });
}

for (const point of ['after_pending', 'after_business_write', 'after_exact_readback', 'before_success_audit']) {
  test(`update recovers without a second mutation after injected ${point} failure`, async () => {
    const ctx = await createRuntimeContext(env);
    const created = await createRegisteredObject(ctx, 'features', `u4-update-fault-create-${point}`, {
      project: 1, requirement: 10, title: `U4 Update Fault ${point}`, description: 'Original', status: 'planned',
    }, { requestId: `u4-update-fault-create-request-${point}`, now: () => new Date('2026-08-16T04:30:00.000Z') });
    const operationKey = `u4-update-fault-${point}`;
    const description = `Recovered ${point}`;
    const beforeCalls = writeCalls.update.get('features') ?? 0;
    let nowMs = Date.parse('2026-08-16T04:31:00.000Z');
    await assert.rejects(
      updateRegisteredObject(ctx, 'features', created.record.id, operationKey, { description }, created.record.updatedAt, {
        requestId: `u4-update-fault-request-${point}`,
        ownerTokenFactory: () => `u4-update-fault-owner-${point}`,
        now: () => new Date(nowMs), leaseMs: 1_000, fault: point,
      }),
      (error) => error.status === 502 && error.message === `fault_injected_${point}` && error.retryable === true,
    );
    const failed = await getRegisteredOperationReceipt(ctx, operationKey, { now: () => new Date(nowMs) });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error.code, `fault_injected_${point}`);

    nowMs += 2_000;
    const recovered = await updateRegisteredObject(ctx, 'features', created.record.id, operationKey, { description }, created.record.updatedAt, {
      requestId: `u4-update-recovery-request-${point}`,
      ownerTokenFactory: () => `u4-update-recovery-owner-${point}`,
      now: () => new Date(nowMs), leaseMs: 1_000,
    });
    assert.equal(recovered.receipt.status, 'committed');
    assert.equal(recovered.record.description, description);
    assert.equal(recovered.before.description, 'Original');
    assert.equal((writeCalls.update.get('features') ?? 0) - beforeCalls, 1);
  });
}

test('identityless create succeeds, replays committed receipt and publishes checkpoint recovery mode', async () => {
  const ctx = await createRuntimeContext(env);
  const nameField = ctx.registry.get('defaulted_objects').fields.find((field) => field.name === 'name');
  nameField.unique = false;
  try {
    const key = 'u1-no-identity-create-001';
    const created = await createRegisteredObject(ctx, 'defaulted_objects', key, { name: 'U1 No Identity' }, { requestId: 'u1-no-identity-first' });
    assert.equal(created.receipt.status, 'committed');
    const replay = await createRegisteredObject(ctx, 'defaulted_objects', key, { name: 'U1 No Identity' }, { requestId: 'u1-no-identity-replay' });
    assert.equal(replay.replayed, true);
    await assert.rejects(() => createRegisteredObject(ctx, 'defaulted_objects', key, { name: 'U1 Different Payload' }), (error) => error.status === 409 && error.message === 'operation_key_conflict');
    const manifest = getRegisteredManifest(ctx, 'defaulted_objects').objects.defaulted_objects;
    assert.equal(manifest.create_allowed, true);
    assert.equal(manifest.idempotent_create_supported, true);
    assert.equal(manifest.create_recovery_mode, 'checkpoint_only_indeterminate_on_ambiguity');
  } finally {
    nameField.unique = true;
  }
});

test('identityless create has one writer at 20 concurrency and recovers only from a durable checkpoint', async () => {
  const ctx = await createRuntimeContext(env);
  const nameField = ctx.registry.get('defaulted_objects').fields.find((field) => field.name === 'name');
  nameField.unique = false;
  try {
    const key = 'u1-no-identity-20-001';
    const beforeWrites = writeCalls.create.get('defaulted_objects') ?? 0;
    const beforeRecords = records.defaulted_objects.size;
    const settled = await Promise.allSettled(Array.from({ length: 20 }, (_, index) => createRegisteredObject(ctx, 'defaulted_objects', key, { name: 'U1 No Identity Twenty' }, { requestId: `u1-no-identity-${index}` })));
    assert.ok(settled.some((entry) => entry.status === 'fulfilled'));
    assert.ok(settled.filter((entry) => entry.status === 'rejected').every((entry) => entry.reason.message === 'operation_in_progress'));
    assert.equal((writeCalls.create.get('defaulted_objects') ?? 0) - beforeWrites, 1);
    assert.equal(records.defaulted_objects.size - beforeRecords, 1);
    const replays = await Promise.all(Array.from({ length: 20 }, () => createRegisteredObject(ctx, 'defaulted_objects', key, { name: 'U1 No Identity Twenty' })));
    assert.ok(replays.every((entry) => entry.replayed === true && entry.receipt.status === 'committed'));

    const checkpointKey = 'u1-no-identity-checkpoint-001';
    let nowMs = Date.parse('2026-08-16T05:00:00.000Z');
    await assert.rejects(() => createRegisteredObject(ctx, 'defaulted_objects', checkpointKey, { name: 'U1 Checkpoint Recovery' }, { now: () => new Date(nowMs), leaseMs: 1_000, fault: 'before_success_audit' }), (error) => error.status === 502);
    nowMs += 2_000;
    const recovered = await createRegisteredObject(ctx, 'defaulted_objects', checkpointKey, { name: 'U1 Checkpoint Recovery' }, { now: () => new Date(nowMs), leaseMs: 1_000 });
    assert.equal(recovered.receipt.status, 'committed');
  } finally {
    nameField.unique = true;
  }
});

test('identityless post-write ambiguity stays indeterminate even when its failure audit cannot persist', async () => {
  const ctx = await createRuntimeContext(env);
  const nameField = ctx.registry.get('defaulted_objects').fields.find((field) => field.name === 'name');
  nameField.unique = false;
  try {
    const key = 'u1-no-identity-ambiguity-001';
    const beforeWrites = writeCalls.create.get('defaulted_objects') ?? 0;
    let nowMs = Date.parse('2026-08-16T05:30:00.000Z');
    failNextFailureAuditCreateWithoutPersist = true;
    await assert.rejects(() => createRegisteredObject(ctx, 'defaulted_objects', key, { name: 'U1 Ambiguous Create' }, { now: () => new Date(nowMs), leaseMs: 1_000, fault: 'after_business_write:indeterminate' }), (error) => error.status === 409 && error.message === 'operation_indeterminate');
    nowMs += 2_000;
    const receipt = await getRegisteredOperationReceipt(ctx, key, { now: () => new Date(nowMs) });
    assert.equal(receipt.status, 'indeterminate');
    assert.equal(receipt.retryable, false);
    await assert.rejects(() => createRegisteredObject(ctx, 'defaulted_objects', key, { name: 'U1 Ambiguous Create' }, { now: () => new Date(nowMs), leaseMs: 1_000 }), (error) => error.status === 409 && error.message === 'operation_indeterminate' && error.retryable === false);
    assert.equal((writeCalls.create.get('defaulted_objects') ?? 0) - beforeWrites, 1);
  } finally {
    nameField.unique = true;
  }
});

test('identityless dispatched create that persists but loses the response is immediately indeterminate and never retries', async () => {
  const ctx = await createRuntimeContext(env);
  const nameField = ctx.registry.get('defaulted_objects').fields.find((field) => field.name === 'name');
  nameField.unique = false;
  try {
    for (const response of ['http_500', 'empty_200']) {
      const key = `u1-dispatch-${response}-001`;
      const beforeWrites = writeCalls.create.get('defaulted_objects') ?? 0;
      let nowMs = Date.parse('2026-08-16T06:00:00.000Z');
      persistNextBusinessCreateResponse = response;
      await assert.rejects(() => createRegisteredObject(ctx, 'defaulted_objects', key, { name: `U1 ${response}` }, { now: () => new Date(nowMs), leaseMs: 1_000 }), (error) => error.status === 409 && error.message === 'operation_indeterminate' && error.retryable === false);
      const firstReceipt = await getRegisteredOperationReceipt(ctx, key, { now: () => new Date(nowMs) });
      assert.equal(firstReceipt.status, 'indeterminate');
      assert.equal(firstReceipt.retryable, false);
      nowMs += 2_000;
      await assert.rejects(() => createRegisteredObject(ctx, 'defaulted_objects', key, { name: `U1 ${response}` }, { now: () => new Date(nowMs), leaseMs: 1_000 }), (error) => error.status === 409 && error.message === 'operation_indeterminate' && error.retryable === false);
      assert.equal((writeCalls.create.get('defaulted_objects') ?? 0) - beforeWrites, 1);
    }
  } finally {
    nameField.unique = true;
  }
});

test('unknown receipts still return 404', async () => {
  const missing = await run('/v2/data/operations/u4-missing-operation-001', { headers: auth });
  assert.equal(missing.status, 404);
  const payload = await missing.json();
  assert.equal(payload.error.code, 'operation_not_found');
  assert.equal(payload.error.retryable, false);
});
