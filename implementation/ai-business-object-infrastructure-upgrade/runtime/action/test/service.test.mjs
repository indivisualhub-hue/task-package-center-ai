import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FileOperationStore } from '../src/operations.mjs';
import { ActionService } from '../src/service.mjs';

class FakeClient {
  constructor() {
    this.projects = new Map([[7, { id: 7, name: 'Synthetic Project', status: 'active' }]]);
    this.tasks = new Map();
    this.audits = new Map();
    this.nextTask = 101;
    this.nextAudit = 501;
  }
  async get(type, id) {
    const map = type === 'projects' ? this.projects : type === 'tasks' ? this.tasks : this.audits;
    const record = map.get(Number(id));
    if (!record) throw Object.assign(new Error('record_not_found'), { code: 'record_not_found', status: 404 });
    return structuredClone(record);
  }
  async create(type, values) {
    if (type === 'tasks') {
      const id = this.nextTask++;
      const record = { id, ...values, project_id: values.project, project: undefined };
      delete record.project;
      this.tasks.set(id, record);
      return structuredClone(record);
    }
    const id = this.nextAudit++;
    const record = { id, ...values };
    this.audits.set(id, record);
    return structuredClone(record);
  }
  async updateTask(id, changes) {
    const before = await this.get('tasks', id);
    const after = { ...before, ...changes };
    this.tasks.set(Number(id), after);
    return structuredClone(after);
  }
}

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'action-adapter-'));
  const client = new FakeClient();
  const service = new ActionService(client, new FileOperationStore(join(directory, 'operations.json')));
  return { client, service };
}

test('creates one related Task, reads it back, and appends an audit', async () => {
  const { service } = await fixture();
  const result = await service.createTask({ operation_key: 'CREATE:TEST:0001', project_id: 7, title: 'Synthetic task', status: 'todo', priority: 'medium' });
  assert.equal(result.verified, true);
  assert.equal(result.task.project_id, 7);
  assert.equal(result.audit.task_id, String(result.task.id));
  assert.equal(result.audit.action_key, 'CREATE:TEST:0001');
});

test('replays the same operation and rejects a conflicting payload', async () => {
  const { service, client } = await fixture();
  const input = { operation_key: 'CREATE:TEST:0002', project_id: 7, title: 'Synthetic task', status: 'todo', priority: 'medium' };
  const first = await service.createTask(input);
  const replay = await service.createTask(input);
  assert.equal(replay.idempotent_replay, true);
  assert.equal(replay.task.id, first.task.id);
  assert.equal(client.tasks.size, 1);
  await assert.rejects(() => service.createTask({ ...input, title: 'Changed payload' }), /operation_key_conflict/);
});

test('updates allowed fields without changing Project and appends an audit', async () => {
  const { service } = await fixture();
  const created = await service.createTask({ operation_key: 'CREATE:TEST:0003', project_id: 7, title: 'Synthetic task', status: 'todo', priority: 'medium' });
  const updated = await service.updateTask(created.task.id, { operation_key: 'UPDATE:TEST:0003', expected_project_id: 7, changes: { status: 'doing', priority: 'high' } });
  assert.equal(updated.before.status, 'todo');
  assert.equal(updated.task.status, 'doing');
  assert.equal(updated.task.project_id, 7);
  assert.equal(updated.audit.operation, 'update');
});

test('fails closed for Project mismatch, forbidden fields, invalid enum, and done', async () => {
  const { service, client } = await fixture();
  const created = await service.createTask({ operation_key: 'CREATE:TEST:0004', project_id: 7, title: 'Synthetic task', status: 'todo', priority: 'medium' });
  const beforeAudits = client.audits.size;
  await assert.rejects(() => service.updateTask(created.task.id, { operation_key: 'UPDATE:TEST:0004A', expected_project_id: 8, changes: { status: 'doing' } }), /project_relation_mismatch/);
  await assert.rejects(() => service.updateTask(created.task.id, { operation_key: 'UPDATE:TEST:0004B', expected_project_id: 7, changes: { project: 8 } }), /field_not_allowed/);
  await assert.rejects(() => service.updateTask(created.task.id, { operation_key: 'UPDATE:TEST:0004C', expected_project_id: 7, changes: { priority: 'urgent' } }), /invalid_priority/);
  await assert.rejects(() => service.updateTask(created.task.id, { operation_key: 'UPDATE:TEST:0004D', expected_project_id: 7, changes: { status: 'done' } }), /done_requires_separate_evidence_gate/);
  assert.equal(client.audits.size, beforeAudits);
  assert.equal((await service.getTask(created.task.id)).task.project_id, 7);
});
