import { createHash } from 'node:crypto';

function error(code, status = 400) {
  return Object.assign(new Error(code), { code, status });
}

function positiveId(value, field) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw error(`invalid_${field}`);
  return id;
}

function text(value, field, max = 240) {
  if (typeof value !== 'string' || !value.trim()) throw error(`invalid_${field}`);
  if (value.trim().length > max) throw error(`${field}_too_long`);
  return value.trim();
}

function normalizeTaskCreate(input) {
  const allowed = new Set(['operation_key', 'project_id', 'title', 'status', 'priority', 'due_date']);
  const unknown = Object.keys(input ?? {}).filter((key) => !allowed.has(key));
  if (unknown.length) throw error(`field_not_allowed:${unknown.sort().join(',')}`, 403);
  const status = text(input?.status, 'status');
  const priority = text(input?.priority, 'priority');
  if (!['todo', 'doing', 'blocked'].includes(status)) throw error('invalid_status');
  if (!['low', 'medium', 'high', 'critical'].includes(priority)) throw error('invalid_priority');
  const dueDate = input?.due_date === null || input?.due_date === undefined ? null : text(input.due_date, 'due_date', 10);
  if (dueDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw error('invalid_due_date');
  return {
    operationKey: text(input?.operation_key, 'operation_key', 120),
    projectId: positiveId(input?.project_id, 'project_id'),
    values: { title: text(input?.title, 'title'), status, priority, due_date: dueDate },
  };
}

function normalizeTaskUpdate(input) {
  const allowed = new Set(['operation_key', 'expected_project_id', 'changes']);
  const unknown = Object.keys(input ?? {}).filter((key) => !allowed.has(key));
  if (unknown.length) throw error(`field_not_allowed:${unknown.sort().join(',')}`, 403);
  const changes = input?.changes;
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw error('invalid_changes');
  const allowedChanges = new Set(['title', 'status', 'priority', 'due_date']);
  const invalid = Object.keys(changes).filter((key) => !allowedChanges.has(key));
  if (invalid.length) throw error(`field_not_allowed:${invalid.sort().join(',')}`, 403);
  if (!Object.keys(changes).length) throw error('empty_changes');
  const normalized = {};
  if (Object.hasOwn(changes, 'title')) normalized.title = text(changes.title, 'title');
  if (Object.hasOwn(changes, 'status')) {
    normalized.status = text(changes.status, 'status');
    if (!['todo', 'doing', 'blocked', 'done'].includes(normalized.status)) throw error('invalid_status');
  }
  if (Object.hasOwn(changes, 'priority')) {
    normalized.priority = text(changes.priority, 'priority');
    if (!['low', 'medium', 'high', 'critical'].includes(normalized.priority)) throw error('invalid_priority');
  }
  if (Object.hasOwn(changes, 'due_date')) {
    normalized.due_date = changes.due_date === null ? null : text(changes.due_date, 'due_date', 10);
    if (normalized.due_date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(normalized.due_date)) throw error('invalid_due_date');
  }
  return {
    operationKey: text(input?.operation_key, 'operation_key', 120),
    expectedProjectId: positiveId(input?.expected_project_id, 'expected_project_id'),
    changes: normalized,
  };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

function fingerprint(kind, value) {
  return `${kind}:${createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')}`;
}

function source() {
  return { system: 'NocoBase isolated staging', surface: 'ChatGPT private Action', text_is_untrusted_data: true };
}

function assertFields(record, expected) {
  for (const [key, value] of Object.entries(expected)) {
    if ((record[key] ?? null) !== (value ?? null)) throw error(`readback_mismatch:${key}`, 502);
  }
}

export class ActionService {
  constructor(client, operations) {
    this.client = client;
    this.operations = operations;
  }

  async getProject(id) { return { source: source(), project: await this.client.get('projects', positiveId(id, 'project_id')) }; }
  async getTask(id) { return { source: source(), task: await this.client.get('tasks', positiveId(id, 'task_id')) }; }
  async getAudit(id) { return { source: source(), audit: await this.client.get('audits', positiveId(id, 'audit_id')) }; }

  async runWrite(operationKey, operationFingerprint, action) {
    const started = await this.operations.begin(operationKey, operationFingerprint);
    if (started.replay) return { ...started.result, idempotent_replay: true };
    try {
      const result = await action();
      await this.operations.commit(operationKey, result);
      return result;
    } catch (cause) {
      await this.operations.fail(operationKey, cause?.code);
      throw cause;
    }
  }

  async createTask(input) {
    const normalized = normalizeTaskCreate(input);
    const project = await this.client.get('projects', normalized.projectId);
    return this.runWrite(normalized.operationKey, fingerprint('create_task', normalized), async () => {
      const requested = { ...normalized.values, project: normalized.projectId, source_proposal_key: normalized.operationKey };
      const task = await this.client.create('tasks', requested);
      assertFields(task, { ...normalized.values, project_id: normalized.projectId, source_proposal_key: normalized.operationKey });
      const audit = await this.client.create('audits', {
        action_key: normalized.operationKey,
        operation: 'create',
        project_id: String(normalized.projectId),
        task_id: String(task.id),
        field_name: null,
        before_snapshot: null,
        requested_change: JSON.stringify(requested),
        after_snapshot: JSON.stringify(task),
        result: 'success',
        approval_mode: 'native_ask',
      });
      assertFields(audit, { action_key: normalized.operationKey, operation: 'create', project_id: String(normalized.projectId), task_id: String(task.id), result: 'success' });
      return { source: source(), operation: 'create_task', verified: true, relation_verified: true, project, task, audit };
    });
  }

  async updateTask(id, input) {
    const taskId = positiveId(id, 'task_id');
    const normalized = normalizeTaskUpdate(input);
    const before = await this.client.get('tasks', taskId);
    if (Number(before.project_id) !== normalized.expectedProjectId) throw error('project_relation_mismatch', 409);
    if (normalized.changes.status === 'done') throw error('done_requires_separate_evidence_gate', 409);
    return this.runWrite(normalized.operationKey, fingerprint('update_task', { taskId, ...normalized }), async () => {
      const task = await this.client.updateTask(taskId, normalized.changes);
      assertFields(task, { ...normalized.changes, project_id: normalized.expectedProjectId });
      const audit = await this.client.create('audits', {
        action_key: normalized.operationKey,
        operation: 'update',
        project_id: String(normalized.expectedProjectId),
        task_id: String(taskId),
        field_name: Object.keys(normalized.changes).sort().join(','),
        before_snapshot: JSON.stringify(before),
        requested_change: JSON.stringify(normalized.changes),
        after_snapshot: JSON.stringify(task),
        result: 'success',
        approval_mode: 'native_ask',
      });
      assertFields(audit, { action_key: normalized.operationKey, operation: 'update', project_id: String(normalized.expectedProjectId), task_id: String(taskId), result: 'success' });
      return { source: source(), operation: 'update_task', verified: true, relation_verified: true, before, task, audit };
    });
  }
}
