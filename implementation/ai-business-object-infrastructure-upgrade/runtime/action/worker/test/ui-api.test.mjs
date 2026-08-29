import assert from 'node:assert/strict';
import test from 'node:test';
import { handleUiApi } from '../src/ui-api.mjs';
import { makeUiFixture } from './fixtures/central-platform-page.mjs';

const env = { ACTION_API_KEY: 'action-test', UNIFIED_API_READ_KEY: 'read-test' };
const fixedNow = () => new Date('2026-08-16T00:00:00.000Z');

async function call(path, { method = 'GET', headers = { Authorization: 'Bearer action-test' }, fixture = makeUiFixture() } = {}) {
  return handleUiApi(new Request(`https://worker.example${path}`, { method, headers }), env, {
    makeAdapter: async () => ({
      registry: fixture.registry,
      readPageSource: async (config) => {
        if (config.pageKey === 'central_platform_home') return fixture.source;
        return {
          ...fixture.source,
          routes: fixture.source.routes.map((route) => route.type === 'page'
            ? { ...route, schemaUid: config.pageSchemaUid, title: '聊天记录' }
            : route),
        };
      },
      exact: fixture.exact,
    }),
    now: fixedNow,
    requestIdFactory: () => 'generated-ui-request-001',
  });
}

test('ui endpoints use the unified envelope, page whitelist and detail ETag', async () => {
  const unauthorized = await call('/v2/ui/pages', { headers: {} });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.value.error.request_id, 'generated-ui-request-001');

  const pages = await call('/v2/ui/pages');
  assert.equal(pages.status, 200);
  assert.equal(pages.value.api_version, 'v2');
  assert.equal(pages.value.service_version, '0.5.2');
  assert.equal(pages.value.registry_version, 'registry-ui-fixture-v1');
  assert.equal(pages.value.data.pages.length, 4);
  assert.deepEqual(
    pages.value.data.pages.map((page) => page.page_key),
    ['chat_records_conversations', 'chat_records_messages', 'chat_records_attachments', 'chat_records_ingest_ledger'],
  );

  const detail = await call('/v2/ui/pages/chat_records_messages');
  assert.equal(detail.status, 200);
  assert.equal(detail.value.data.title, '聊天记录｜消息表');
  assert.equal(detail.value.data.blocks.length, 14);
  assert.equal(detail.headers.ETag, `"${detail.value.data.view_version}"`);

  const hidden = await call('/v2/ui/pages/users_admin');
  assert.equal(hidden.status, 404);
  assert.equal(hidden.value.error.code, 'ui_page_not_found');
  assert.equal(JSON.stringify(hidden.value).includes('schemaUid'), false);

  const readOnly = await call('/v2/ui/pages', { headers: { Authorization: 'Bearer read-test' } });
  assert.equal(readOnly.status, 200);
});

test('ui routes are read-only and invalid page keys never reach a raw schema source', async () => {
  const post = await call('/v2/ui/pages', { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.value.error.code, 'operation_not_allowed');

  const invalid = await call('/v2/ui/pages/%2Fapi%2Fusers');
  assert.equal(invalid.status, 400);
  assert.equal(invalid.value.error.code, 'invalid_page_key');
});

test('placement uses the exact same record ID and only confirmed UI filter/block facts', async () => {
  const hit = await call('/v2/ui/placements/central_projects/101');
  assert.equal(hit.status, 200);
  assert.equal(hit.value.data.object_type, 'central_projects');
  assert.equal(hit.value.data.record.id, 101);
  assert.equal(hit.value.data.placement_status, 'confirmed');
  assert.equal(hit.value.data.placement.block_key, 'table_central_projects_1');
  assert.equal(hit.value.data.placement.default_filter[0].field, 'name');
  assert.equal(hit.value.data.placement.default_filter[0].value, '中台 V1');
  assert.equal(hit.value.data.placement.default_sort[0], '-updatedAt');
  assert.equal(hit.value.data.related_context[0].relation_name, 'section');
  assert.equal(hit.value.data.related_context[0].display_name, '中台开发与迭代');

  const unmapped = await call('/v2/ui/placements/central_projects/102');
  assert.equal(unmapped.status, 200);
  assert.equal(unmapped.value.data.record.id, 102);
  assert.equal(unmapped.value.data.placement_status, 'unmapped');
  assert.deepEqual(unmapped.value.data.reasons, ['no_matching_ui_block']);
});

test('placement exposes ambiguity and UI/dependency failures without guessing', async () => {
  const workItem = await call('/v2/ui/placements/central_work_items/104');
  assert.equal(workItem.status, 200);
  assert.equal(workItem.value.data.placement_status, 'confirmed');
  assert.match(workItem.value.data.placement.block_key, /^table_central_work_items_\d+$/);

  const twoTableViews = await call('/v2/ui/placements/central_projects/101', { fixture: makeUiFixture({ duplicateProjectTable: true }) });
  assert.equal(twoTableViews.status, 200);
  assert.equal(twoTableViews.value.data.placement_status, 'partial');
  assert.equal(twoTableViews.value.data.reasons[0], 'multiple_placement_candidates');
  assert.equal(twoTableViews.value.data.candidates.length, 2);

  const createOnly = await call('/v2/ui/placements/central_work_items/104', { fixture: makeUiFixture({ omitWorkItemTable: true }) });
  assert.equal(createOnly.status, 200);
  assert.equal(createOnly.value.data.placement_status, 'unmapped');
  assert.deepEqual(createOnly.value.data.reasons, ['no_matching_ui_block']);

  const malformed = makeUiFixture();
  malformed.source.content_schema = { 'x-component': 'UnknownGrid' };
  const unknownSchema = await call('/v2/ui/placements/central_projects/101', { fixture: malformed });
  assert.equal(unknownSchema.status, 502);
  assert.equal(unknownSchema.value.error.code, 'ui_schema_root_invalid');

  const dependency = makeUiFixture();
  dependency.exact = async () => { throw Object.assign(new Error('upstream_unavailable'), { status: 502 }); };
  const unavailable = await call('/v2/ui/placements/central_projects/101', { fixture: dependency });
  assert.equal(unavailable.status, 502);
  assert.equal(unavailable.value.error.code, 'upstream_unavailable');
});

test('relation exact-read failure is partial evidence, never a confirmed placement', async () => {
  const fixture = makeUiFixture();
  const exact = fixture.exact;
  fixture.exact = async (objectType, recordId) => {
    if (objectType === 'central_sections') throw Object.assign(new Error('relation_read_forbidden'), { status: 403 });
    return exact(objectType, recordId);
  };
  const result = await call('/v2/ui/placements/central_projects/101', { fixture });
  assert.equal(result.status, 200);
  assert.equal(result.value.data.placement_status, 'partial');
  assert.equal(result.value.data.placement.block_key, 'table_central_projects_1');
  assert.equal(result.value.data.related_context[0].resolution, 'partial');
  assert.equal(result.value.data.related_context[0].reason, 'relation_read_forbidden');
});
