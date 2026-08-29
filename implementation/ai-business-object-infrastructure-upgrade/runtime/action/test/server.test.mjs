import assert from 'node:assert/strict';
import test from 'node:test';
import { buildServer } from '../src/server.mjs';

async function withServer(run) {
  const service = {
    getProject: async (id) => ({ project: { id: Number(id) } }),
    getTask: async (id) => ({ task: { id: Number(id) } }),
    getAudit: async (id) => ({ audit: { id: Number(id) } }),
    createTask: async (body) => ({ operation: 'create_task', body }),
    updateTask: async (id, body) => ({ operation: 'update_task', id: Number(id), body }),
  };
  const server = buildServer({ service, actionApiKey: 'test-action-key', publicBaseUrl: 'https://action.example.test' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise((resolve) => server.close(resolve)); }
}

test('publishes a schema with no list or delete operations', async () => withServer(async (base) => {
  const schema = await (await fetch(`${base}/openapi.json`)).json();
  assert.equal(schema.paths['/v1/tasks'].delete, undefined);
  assert.equal(schema.paths['/v1/tasks'].get, undefined);
  assert.equal(schema.paths['/v1/tasks/{taskId}'].delete, undefined);
  assert.equal(schema.paths['/v1/tasks/{taskId}'].patch.operationId, 'updateTaskControlled');
}));

test('requires bearer auth and rejects unregistered v1 methods', async () => withServer(async (base) => {
  assert.equal((await fetch(`${base}/v1/projects/7`)).status, 401);
  assert.equal((await fetch(`${base}/v1/projects/7`, { headers: { Authorization: 'Bearer test-action-key' } })).status, 200);
  assert.equal((await fetch(`${base}/v1/tasks/7`, { method: 'DELETE', headers: { Authorization: 'Bearer test-action-key' } })).status, 405);
  assert.equal((await fetch(`${base}/v1/users/1`, { headers: { Authorization: 'Bearer test-action-key' } })).status, 405);
}));

test('routes all five registered capabilities over HTTP', async () => withServer(async (base) => {
  const headers = { Authorization: 'Bearer test-action-key', 'Content-Type': 'application/json' };
  const project = await (await fetch(`${base}/v1/projects/7`, { headers })).json();
  const task = await (await fetch(`${base}/v1/tasks/11`, { headers })).json();
  const audit = await (await fetch(`${base}/v1/audits/21`, { headers })).json();
  const created = await (await fetch(`${base}/v1/tasks`, { method: 'POST', headers, body: JSON.stringify({ operation_key: 'CREATE:HTTP:0001' }) })).json();
  const updated = await (await fetch(`${base}/v1/tasks/11`, { method: 'PATCH', headers, body: JSON.stringify({ operation_key: 'UPDATE:HTTP:0001' }) })).json();
  assert.equal(project.project.id, 7);
  assert.equal(task.task.id, 11);
  assert.equal(audit.audit.id, 21);
  assert.equal(created.operation, 'create_task');
  assert.equal(updated.operation, 'update_task');
}));
