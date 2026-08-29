import { execFileSync } from 'node:child_process';

const base = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
const projectId = 380345457508352;
const key = execFileSync('security', [
  'find-generic-password',
  '-s', 'com.indivisual.nocobase.chatgpt-action-rw.20260813',
  '-a', 'action_api_key',
  '-w',
], { encoding: 'utf8' }).trim();

function curl(path, { method = 'GET', body, expect = 200, auth = true } = {}) {
  const args = [
    '--silent', '--show-error', '--max-time', '45',
    '--proxy', 'http://127.0.0.1:6789',
    '--request', method,
    '--header', 'Accept: application/json',
    ...(auth ? ['--header', `Authorization: Bearer ${key}`] : []),
    ...(body === undefined ? [] : ['--header', 'Content-Type: application/json', '--data-binary', JSON.stringify(body)]),
    '--write-out', '\n%{http_code}',
    `${base}${path}`,
  ];
  const output = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 2_000_000 });
  const split = output.lastIndexOf('\n');
  const payload = JSON.parse(output.slice(0, split));
  const status = Number(output.slice(split + 1));
  if (status !== expect) throw new Error(`unexpected_status:${path}:${status}:${JSON.stringify(payload)}`);
  return payload;
}

const suffix = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const createKey = `chatgpt-action-create-${suffix}-a1`;
const updateKey = `chatgpt-action-update-${suffix}-b1`;
const createBody = {
  operation_key: createKey,
  project_id: projectId,
  title: `[ACCEPTANCE][RETAIN] GPT Action RW ${suffix}`,
  status: 'todo',
  priority: 'medium',
  due_date: null,
};

const create = curl('/v1/tasks', { method: 'POST', body: createBody });
const taskAfterCreate = curl(`/v1/tasks/${create.task.id}`);
const auditAfterCreate = curl(`/v1/audits/${create.audit.id}`);
const updateBody = {
  operation_key: updateKey,
  expected_project_id: projectId,
  changes: { status: 'doing', priority: 'high' },
};
const update = curl(`/v1/tasks/${create.task.id}`, { method: 'PATCH', body: updateBody });
const taskAfterUpdate = curl(`/v1/tasks/${create.task.id}`);
const auditAfterUpdate = curl(`/v1/audits/${update.audit.id}`);
const attemptAudit = curl(`/v1/audits/${update.attempt_audit_id}`);
const exactTaskAfterCreate = taskAfterCreate.task ?? taskAfterCreate;
const exactAuditAfterCreate = auditAfterCreate.audit ?? auditAfterCreate;
const exactTaskAfterUpdate = taskAfterUpdate.task ?? taskAfterUpdate;
const exactAuditAfterUpdate = auditAfterUpdate.audit ?? auditAfterUpdate;
const exactAttemptAudit = attemptAudit.audit ?? attemptAudit;

const negatives = {
  no_auth: curl(`/v1/tasks/${create.task.id}`, { auth: false, expect: 401 }),
  wrong_project: curl('/v1/tasks', { method: 'POST', body: { ...createBody, operation_key: `${createKey}-wrong-project`, project_id: 1 }, expect: 403 }),
  unknown_field: curl('/v1/tasks', { method: 'POST', body: { ...createBody, operation_key: `${createKey}-unknown`, forbidden: true }, expect: 400 }),
  done_gate: curl(`/v1/tasks/${create.task.id}`, { method: 'PATCH', body: { operation_key: `${updateKey}-done`, expected_project_id: projectId, changes: { status: 'done' } }, expect: 400 }),
  list_blocked: curl('/v1/tasks?list=1', { expect: 405 }),
  delete_blocked: curl(`/v1/tasks/${create.task.id}`, { method: 'DELETE', expect: 405 }),
  operation_conflict: curl('/v1/tasks', { method: 'POST', body: { ...createBody, title: `${createBody.title} conflict` }, expect: 409 }),
};

const checks = {
  create_verified: create.verified === true,
  create_relation: Number(exactTaskAfterCreate.project_id) === projectId,
  create_audit: exactAuditAfterCreate.action_key === createKey && exactAuditAfterCreate.operation === 'create' && exactAuditAfterCreate.result === 'success',
  update_verified: update.verified === true,
  update_values: exactTaskAfterUpdate.status === 'doing' && exactTaskAfterUpdate.priority === 'high',
  update_relation: Number(exactTaskAfterUpdate.project_id) === projectId,
  update_audit: exactAuditAfterUpdate.action_key === updateKey && exactAuditAfterUpdate.operation === 'update' && exactAuditAfterUpdate.result === 'success',
  append_only_attempt: exactAttemptAudit.result === 'failed' && exactAttemptAudit.action_key.startsWith('pending:'),
  negative_count: Object.keys(negatives).length === 7,
};
if (Object.values(checks).some((value) => value !== true)) throw new Error(`acceptance_failed:${JSON.stringify(checks)}`);

process.stdout.write(`${JSON.stringify({
  result: 'PASS',
  worker: base,
  project_id: projectId,
  task_id: create.task.id,
  create_audit_id: create.audit.id,
  update_audit_id: update.audit.id,
  attempt_audit_id: update.attempt_audit_id,
  create_operation_key: createKey,
  update_operation_key: updateKey,
  final_task: exactTaskAfterUpdate,
  checks,
  negatives: Object.fromEntries(Object.entries(negatives).map(([name, value]) => [name, value.error ?? value])),
}, null, 2)}\n`);
