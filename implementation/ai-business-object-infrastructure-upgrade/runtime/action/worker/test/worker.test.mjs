import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.mjs';

const env = { ACTION_API_KEY: 'action-test', NOCOBASE_API_KEY: 'nocobase-test' };
const run = (path, init = {}) => worker.fetch(new Request(`https://worker.example${path}`, init), env);

test('publishes legacy, unified-data and safe-view v2 surfaces with registered delete', async () => {
  const health = await (await run('/healthz')).json();
  assert.equal(health.registry_source, 'zt_ai_business_object_registry_v01');
  const schema = await (await run('/openapi.json')).json();
  assert.equal(health.version, schema.info.version);
  assert.deepEqual(
    Object.keys(schema.paths).filter((path) => !path.startsWith('/v2/data/') && !path.startsWith('/v2/ui/')).sort(),
    ['/v2/manifest', '/v2/objects', '/v2/objects/{objectType}/{recordId}'],
  );
  assert.equal(Object.keys(schema.paths).filter((path) => path.startsWith('/v2/data/')).length, 12);
  assert.deepEqual(Object.keys(schema.paths).filter((path) => path.startsWith('/v2/ui/')).sort(), ['/v2/ui/pages', '/v2/ui/pages/{pageKey}', '/v2/ui/placements/{objectType}/{recordId}']);
  assert.equal(JSON.stringify(schema).includes('delete'), true);
  assert.equal(Object.values(schema.paths).some((path) => path.delete), true);
  assert.equal(await (await run('/v1/tasks')).status, 401);
});

test('fails closed before all protected operations', async () => {
  assert.equal((await run('/v2/manifest')).status, 401);
  const ui = await run('/v2/ui/pages');
  assert.equal(ui.status, 401);
  assert.equal((await ui.json()).error.code, 'unauthorized');
  assert.equal((await run('/v1/tasks', { headers: { Authorization: 'Bearer action-test' } })).status, 404);
  assert.equal((await run('/v2/objects/projects/1', { method: 'PUT', headers: { Authorization: 'Bearer action-test' } })).status, 405);
});
