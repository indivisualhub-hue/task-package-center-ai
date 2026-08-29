import assert from 'node:assert/strict';
import test from 'node:test';
import { UnifiedApiClient, UnifiedApiError } from '../src/api-client.mjs';
import { ProjectOsService } from '../src/service.mjs';
import { fakeUnifiedApiFetch } from './helpers.mjs';

const build = (calls = []) => new ProjectOsService(new UnifiedApiClient({
  baseUrl: 'https://api.example.test',
  apiKey: 'u-test',
  fetchImpl: fakeUnifiedApiFetch(calls),
  sleep: async () => {},
  requestIdFactory: () => 'fixture-request',
}));

test('all 16 service methods are mechanical fixed unified-API mappings', async () => {
  const calls = [];
  const service = build(calls);
  const results = await Promise.all([
    service.manifest(),
    service.queryBusinessObjects({ objectType: 'tasks', query: '中文 值', status: 'doing', projectId: 1, relationName: 'objective', relationId: 2, filtersJson: '{"priority":"high"}', sort: '-updatedAt', page: 2, pageSize: 50 }),
    service.getBusinessObjectExact({ objectType: 'tasks', recordId: 3 }),
    service.getBusinessObjectPlacement({ objectType: 'central_projects', recordId: 101 }),
    service.overview({ recentLimit: 4 }),
    service.projectDetail({ project: '项目 A', includeSoftwareEngineering: false }),
    service.listObjects({ objectType: 'projects', page: 1, pageSize: 20 }),
    service.domainStatus({ domain: 'software_engineering', includeWorkflowHealth: false }),
    service.centralOverview(),
    service.centralSectionDetail({ section: '中台开发与迭代' }),
    service.centralProjectDetail({ project: '中台 V1' }),
    service.centralWorkItemDetail({ workItem: '工作事项 A' }),
    service.listCentralObjects({ objectType: 'central_work_items', status: '进行中', page: 3, pageSize: 10 }),
    service.centralReferenceAndRules({ section: '中台开发与迭代', reviewState: 'due' }),
    service.listFrontendPages(),
    service.getFrontendPageContract({ pageKey: 'central_platform_home' }),
  ]);

  assert.equal(results.length, 16);
  assert.equal(calls.length, 16);
  assert.ok(calls.every((call) => call.method === 'GET' && call.authorization === 'Bearer u-test'));
  assert.ok(calls.every((call) => call.pathname.startsWith('/v2/data/') || call.pathname.startsWith('/v2/ui/')));
  assert.deepEqual(calls.map((call) => call.pathname), [
    '/v2/data/manifest',
    '/v2/data/objects',
    '/v2/data/objects/tasks/3',
    '/v2/ui/placements/central_projects/101',
    '/v2/data/cockpit-overview',
    '/v2/data/projects/%E9%A1%B9%E7%9B%AE%20A/detail',
    '/v2/data/objects',
    '/v2/data/domains/software_engineering/workflow-status',
    '/v2/data/central/overview',
    '/v2/data/central/sections/%E4%B8%AD%E5%8F%B0%E5%BC%80%E5%8F%91%E4%B8%8E%E8%BF%AD%E4%BB%A3',
    '/v2/data/central/projects/%E4%B8%AD%E5%8F%B0%20V1',
    '/v2/data/central/work-items/%E5%B7%A5%E4%BD%9C%E4%BA%8B%E9%A1%B9%20A',
    '/v2/data/objects',
    '/v2/data/central/reference-rules',
    '/v2/ui/pages',
    '/v2/ui/pages/central_platform_home',
  ]);
  assert.deepEqual(calls[1].query, {
    object_type: 'tasks', query: '中文 值', status: 'doing', project_id: '1', relation_name: 'objective', relation_id: '2',
    filters_json: '{"priority":"high"}', sort: '-updatedAt', page: '2', page_size: '50',
  });
  assert.deepEqual(calls[5].query, { include_software_engineering: 'false' });
  assert.deepEqual(calls[13].query, { section: '中台开发与迭代', review_state: 'due' });
  assert.ok(results.every((value) => value.api_version === 'v2' && value.request_id === 'mcp-fixture-request'));
});

test('API success JSON is returned without truncation or business reshaping', async () => {
  const service = build();
  const result = await service.queryBusinessObjects({ objectType: 'projects', query: 'long' });
  assert.equal(result.data.long_text.length, 8_001);
  assert.equal(result.data.query.query, 'long');
  assert.equal(result.registry_version, 'bo-registry-test-v1');
});

test('API failures preserve the complete safe error envelope', async () => {
  const service = build();
  await assert.rejects(
    service.queryBusinessObjects({ objectType: 'users' }),
    (error) => {
      assert.ok(error instanceof UnifiedApiError);
      assert.equal(error.status, 403);
      assert.deepEqual(error.payload, {
        error: {
          code: 'object_type_not_allowed',
          message: 'object type not allowed',
          http_status: 403,
          retryable: false,
          request_id: 'mcp-fixture-request',
        },
      });
      return true;
    },
  );
});

test('project list tool is a mechanical mapping with no operation-specific query rewrite', async () => {
  const calls = [];
  const service = build(calls);
  await service.listObjects({
    objectType: 'projects',
    query: 'caller supplied exact query',
    status: 'done',
    page: 9,
    pageSize: 50,
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].query, {
    object_type: 'projects',
    query: 'caller supplied exact query',
    status: 'done',
    sort: '-updatedAt',
    page: '9',
    page_size: '50',
  });
});
