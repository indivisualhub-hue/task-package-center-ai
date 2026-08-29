import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateRegistryVersion,
  reconcileSchema,
  schemaIsReconciled,
} from '../scripts/reconcile-retired-project-relations.mjs';

const stale = {
  logical_fields: ['id', 'project', 'thread', 'content', 'createdAt'],
  output_fields: ['id', 'content', 'project_id', 'thread_id', 'createdAt'],
  filter_fields: ['id', 'project', 'thread', 'content', 'createdAt'],
  sort_fields: ['id', 'content', 'project_id', 'createdAt'],
  relations: {
    project: { foreign_key: 'project_id', target_type: 'central_projects', target_collection: 'zt_v01_projects', required: true },
    thread: { foreign_key: 'thread_id', target_type: 'conversation_test_threads', required: true },
  },
  fields: [
    { name: 'id', type: 'snowflakeId', writable: false },
    { name: 'project', type: 'belongsTo', writable: false, relation: { foreign_key: 'project_id' } },
    { name: 'thread', type: 'belongsTo', writable: false, relation: { foreign_key: 'thread_id' } },
    { name: 'content', type: 'text', writable: false },
    { name: 'createdAt', type: 'date', writable: false },
  ],
};

test('reconciliation removes only the retired project relation and exposes the retained reference read-only', () => {
  const result = reconcileSchema(stale);
  assert.equal(schemaIsReconciled(result), true);
  assert.deepEqual(result.relations.thread, stale.relations.thread);
  assert.equal(result.relations.project, undefined);
  assert.ok(result.logical_fields.includes('legacy_project_ref'));
  assert.ok(result.output_fields.includes('legacy_project_ref'));
  assert.ok(!result.output_fields.includes('project_id'));
  assert.equal(result.fields.find((field) => field.name === 'legacy_project_ref').writable, false);
});

test('reconciliation is idempotent and the registry version changes with schema truth', () => {
  const once = reconcileSchema(stale);
  const twice = reconcileSchema(once);
  assert.deepEqual(twice, once);
  const row = { object_type: 'conversation_test_events', collection_name: 'zt_chat_test_v01_events', access_profile: 'business_read', active: true };
  const before = calculateRegistryVersion([{ ...row, schema_json: JSON.stringify(stale) }]);
  const after = calculateRegistryVersion([{ ...row, schema_json: JSON.stringify(once) }]);
  assert.notEqual(after, before);
  assert.equal(calculateRegistryVersion([{ ...row, schema_json: JSON.stringify(twice) }]), after);
});
