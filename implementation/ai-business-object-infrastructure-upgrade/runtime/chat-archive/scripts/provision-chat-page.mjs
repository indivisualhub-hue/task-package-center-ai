import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAT_COLLECTIONS } from '../src/contract.mjs';
import { adminToken, payloadData, payloadRows, request } from '../src/nocobase.mjs';

const execute = process.argv.includes('--execute');
const PAGE_TITLE = '聊天记录';
const PAGE_UID = 'ztchatpage01';
const AUDIENCE_ROLES = ['admin', 'chatgpt_project_os_readonly_v01', 'chatgpt_action_task_rw_v01'];
const EXCLUDED_ROLES = ['member', 'claude_project_os_rw_v01'];
const PAGE_DEFINITIONS = Object.freeze([
  {
    key: 'chat_records_conversations',
    title: '会话表',
    uid: 'ztchatconv01',
    name: 'ztchatcvtab1',
    collection: 'zt_chat_v01_conversations',
    fields: [
      'data_type', 'conversation_key', 'source_system', 'account_range_alias', 'source_thread_ref',
      'title', 'manual_archive_confirmation', 'ingest_status', 'first_ingest_batch', 'createdAt', 'updatedAt',
    ],
    sort: ['-updatedAt'],
    expectedTestCount: 1,
    description: '一段 Codex 任务对应一条会话。默认只显示正式记录；测试验收期间仅由受控管理员临时切换测试口径。',
  },
  {
    key: 'chat_records_messages',
    title: '消息表',
    uid: 'ztchatmsg001',
    name: 'ztchatmgtab1',
    collection: 'zt_chat_v01_messages',
    fields: [
      'data_type', 'message_key', 'conversation_ref', 'source_message_id', 'source_sequence',
      'source_occurred_at', 'role', 'phase', 'visible_original_text', 'original_visible_content_json',
      'content_bytes', 'original_sha256', 'first_ingest_batch', 'createdAt',
    ],
    sort: ['source_sequence'],
    expectedTestCount: 8,
    description: '只保存用户与 AI 可见原文，不包含工具调用、工具返回、系统内容或隐藏推理。原文列最多显示三行，鼠标悬停可查看完整内容。',
  },
  {
    key: 'chat_records_attachments',
    title: '附件表',
    uid: 'ztchatatt001',
    name: 'ztchatattab1',
    collection: 'zt_chat_v01_assets',
    fields: [
      'data_type', 'asset_key', 'message_ref', 'source_attachment_id', 'message_sequence',
      'original_filename', 'mime', 'bytes', 'sha256', 'r2_object_key', 'first_ingest_batch', 'createdAt',
    ],
    sort: ['createdAt'],
    expectedTestCount: 1,
    description: '附件仅供受控查看，本页没有新增、替换或删除入口。对象存储位置可读回，实体文件仍保持私有。',
  },
  {
    key: 'chat_records_ingest_ledger',
    title: '导入台账',
    uid: 'ztchatled001',
    name: 'ztchatldtab1',
    collection: 'zt_chat_v01_ingest_ledger',
    fields: [
      'data_type', 'ingest_key', 'conversation_ref', 'source_system', 'source_thread_ref',
      'source_file_sha256', 'source_file_bytes', 'parser_version', 'plane_approval_ref', 'expected_count',
      'written_count', 'deduplicated_count', 'failed_count', 'attachment_count', 'status', 'failure_summary',
      'canonical_sha256', 'started_at', 'completed_at', 'evidence_reference', 'createdAt',
    ],
    sort: ['-started_at'],
    expectedTestCount: 3,
    description: '每一批导入都留存数量、去重、冲突与证据指针；台账不保存正文或附件内容。',
  },
]);

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidenceDir = resolve(root, 'evidence');
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const uid = () => randomBytes(6).toString('hex');
const common = (schema) => ({ _isJSONSchemaObject: true, version: '2.0', ...schema, 'x-app-version': '2.1.37', 'x-uid': uid() });

function markdown(content) {
  const block = common({
    type: 'void',
    'x-settings': 'blockSettings:markdown',
    'x-decorator': 'CardItem',
    'x-decorator-props': { name: 'markdown', engine: 'handlebars' },
    'x-component': 'Markdown.Void',
    'x-editable': false,
    'x-component-props': { content },
  });
  return common({
    type: 'void',
    'x-component': 'Grid.Row',
    properties: { [uid()]: common({ type: 'void', 'x-component': 'Grid.Col', properties: { [uid()]: block } }) },
  });
}

function column(collection, field, index) {
  const isLongText = ['visible_original_text', 'original_visible_content_json', 'failure_summary'].includes(field);
  const props = {
    ellipsis: isLongText ? { showTitle: true } : true,
    width: isLongText ? 360 : index < 2 ? 220 : 180,
    ...(index < 2 ? { fixed: 'left' } : {}),
    ...(isLongText ? {
      style: {
        display: '-webkit-box',
        WebkitLineClamp: 3,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
        whiteSpace: 'normal',
      },
    } : {}),
  };
  const fieldSchema = common({
    'x-collection-field': `${collection}.${field}`,
    'x-component': 'CollectionField',
    'x-component-props': props,
    'x-read-pretty': true,
    'x-decorator': null,
    'x-decorator-props': { labelStyle: { display: 'none' } },
  });
  return common({
    type: 'void',
    'x-decorator': 'TableV2.Column.Decorator',
    'x-toolbar': 'TableColumnSchemaToolbar',
    'x-settings': 'fieldSettings:TableColumn',
    'x-component': 'TableV2.Column',
    'x-component-props': { width: props.width, ...(index < 2 ? { fixed: 'left' } : {}) },
    properties: { [field]: fieldSchema },
  });
}

function filterAction() {
  return common({
    type: 'void',
    title: '筛选（正式记录）',
    'x-action': 'filter',
    'x-toolbar': 'ActionSchemaToolbar',
    'x-settings': 'actionSettings:filter',
    'x-component': 'Filter.Action',
    'x-use-component-props': 'useFilterActionProps',
    'x-component-props': { icon: 'FilterOutlined' },
  });
}

function table(definition) {
  const columns = Object.fromEntries(definition.fields.map((field, index) => [uid(), column(definition.collection, field, index)]));
  const actions = common({
    type: 'void',
    'x-initializer': 'table:configureActions',
    'x-component': 'ActionBar',
    'x-component-props': { style: { marginBottom: 'var(--nb-spacing)' } },
    properties: { [uid()]: filterAction() },
  });
  const tableSchema = common({
    type: 'array',
    'x-initializer': 'table:configureColumns',
    'x-component': 'TableV2',
    'x-use-component-props': 'useTableBlockProps',
    'x-component-props': { rowKey: 'id', scroll: { x: 'max-content' }, pagination: { pageSize: 20 } },
    properties: columns,
  });
  const block = common({
    type: 'void',
    'x-decorator': 'TableBlockProvider',
    'x-acl-action': `${definition.collection}:list`,
    'x-use-decorator-props': 'useTableBlockDecoratorProps',
    'x-decorator-props': {
      collection: definition.collection,
      dataSource: 'main',
      action: 'list',
      params: { pageSize: 20, sort: definition.sort, filter: { data_type: { $eq: '正式记录' } } },
      showIndex: false,
      dragSort: false,
    },
    'x-toolbar': 'BlockSchemaToolbar',
    'x-settings': 'blockSettings:table',
    'x-component': 'CardItem',
    'x-component-props': { title: definition.title },
    'x-filter-targets': [],
    properties: { [uid()]: actions, [uid()]: tableSchema },
  });
  return common({
    type: 'void',
    'x-component': 'Grid.Row',
    properties: { [uid()]: common({ type: 'void', 'x-component': 'Grid.Col', properties: { [uid()]: block } }) },
  });
}

async function countRows(token, collection, dataType) {
  const params = new URLSearchParams({ page: '1', pageSize: '1', fields: 'id' });
  params.set('filter', JSON.stringify({ data_type: dataType }));
  const response = await request(`/api/${collection}:list?${params}`, { token });
  const meta = response.payload?.meta ?? response.payload?.data?.meta ?? {};
  return Number(meta.count ?? meta.total ?? payloadRows(response.payload).length);
}

async function schemaOrNull(token, schemaUid) {
  const response = await request(`/api/uiSchemas:getJsonSchema/${encodeURIComponent(schemaUid)}`, { token, allowError: true });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`ui_schema_read_failed:${schemaUid}:${response.status}`);
  const schema = payloadData(response.payload);
  return schema && typeof schema === 'object' && Object.keys(schema).length ? schema : null;
}

async function readLive(token) {
  const [routesResponse, schemas, counts] = await Promise.all([
    request('/api/desktopRoutes:list?pageSize=500&sort=sort', { token }),
    Promise.all([PAGE_UID, ...PAGE_DEFINITIONS.map((item) => item.uid)].map((schemaUid) => schemaOrNull(token, schemaUid))),
    Promise.all(PAGE_DEFINITIONS.map(async (definition) => ({
      collection: definition.collection,
      formal: await countRows(token, definition.collection, '正式记录'),
      test: await countRows(token, definition.collection, '测试记录'),
    }))),
  ]);
  return { routes: payloadRows(routesResponse.payload), schemas, counts };
}

function assertCollections(metadata) {
  const byName = new Map(metadata.map((collection) => [collection.name, collection]));
  for (const definition of PAGE_DEFINITIONS) {
    const live = byName.get(definition.collection);
    if (!live) throw new Error(`page_collection_missing:${definition.collection}`);
    const fields = new Set((live.fields ?? []).map((field) => field.name));
    for (const field of definition.fields) if (!fields.has(field)) throw new Error(`page_field_missing:${definition.collection}:${field}`);
  }
}

function assertPreflight(state) {
  if (state.schemas.some(Boolean)) throw new Error('chat_page_schema_collision');
  const targetUids = new Set([PAGE_UID, ...PAGE_DEFINITIONS.map((item) => item.uid)]);
  const collisions = state.routes.filter((route) => route.title === PAGE_TITLE || targetUids.has(route.schemaUid));
  if (collisions.length) throw new Error(`chat_page_route_collision:${collisions.length}`);
  for (const definition of PAGE_DEFINITIONS) {
    const count = state.counts.find((item) => item.collection === definition.collection);
    if (count.formal !== 0 || count.test !== definition.expectedTestCount) {
      throw new Error(`chat_page_test_baseline_mismatch:${definition.collection}:${count.formal}:${count.test}`);
    }
  }
}

function validateGrid(schema, definition) {
  const raw = JSON.stringify(schema);
  if (schema?.['x-component'] !== 'Grid') throw new Error(`page_grid_invalid:${definition.key}`);
  if (!raw.includes('Filter.Action') || /useCreateActionProps|useUpdateActionProps|useDestroyActionProps|DestroyRecordAction/.test(raw)) {
    throw new Error(`page_action_boundary_invalid:${definition.key}`);
  }
  for (const field of definition.fields) if (!raw.includes(`${definition.collection}.${field}`)) throw new Error(`page_grid_field_missing:${definition.key}:${field}`);
}

const token = await adminToken();
const [metadataResponse, before] = await Promise.all([
  request('/api/collections:listMeta?pageSize=500', { token }),
  readLive(token),
]);
assertCollections(payloadRows(metadataResponse.payload));
assertPreflight(before);

const preflight = {
  result: 'PASS',
  mode: execute ? 'execute_requested' : 'dry_run',
  environment: 'isolated-staging',
  target: { title: PAGE_TITLE, route: `/admin/${PAGE_UID}`, page_uid: PAGE_UID },
  tabs: PAGE_DEFINITIONS.map((item) => ({ title: item.title, grid_uid: item.uid, collection: item.collection, fields: item.fields })),
  counts: before.counts,
  writes_if_executed: { routes: 5, page_schema_nodes: 5, page_blocks: 8, role_route_maps: 15, records: 0, data_permissions: 0, production: 0 },
  secrets_recorded: false,
};
if (!execute) {
  console.log(JSON.stringify(preflight, null, 2));
  process.exit(0);
}

const created = { parentRouteId: null, schemas: [] };
try {
  await request('/api/uiSchemas:insert', {
    method: 'POST', token,
    body: {
      type: 'void',
      'x-component': 'Page',
      'x-uid': PAGE_UID,
      properties: Object.fromEntries(PAGE_DEFINITIONS.map((definition) => [definition.name, {
        type: 'void',
        'x-component': 'Grid',
        'x-initializer': 'page:addBlock',
        'x-uid': definition.uid,
        'x-async': true,
        properties: {},
      }])),
    },
  });
  created.schemas.push(PAGE_UID);

  const parentResponse = await request('/api/desktopRoutes:create', {
    method: 'POST', token,
    body: { title: PAGE_TITLE, type: 'page', schemaUid: PAGE_UID, sort: 1, hideInMenu: false, enableTabs: true },
  });
  const parent = payloadData(parentResponse.payload);
  if (!parent?.id) throw new Error('chat_page_parent_route_id_missing');
  created.parentRouteId = parent.id;

  const tabRoutes = [];
  for (let index = 0; index < PAGE_DEFINITIONS.length; index += 1) {
    const definition = PAGE_DEFINITIONS[index];
    const response = await request('/api/desktopRoutes:create', {
      method: 'POST', token,
      body: {
        parentId: parent.id,
        title: definition.title,
        type: 'tabs',
        schemaUid: definition.uid,
        tabSchemaName: definition.name,
        sort: index + 1,
        hidden: true,
      },
    });
    const route = payloadData(response.payload);
    if (!route?.id) throw new Error(`chat_page_tab_route_id_missing:${definition.key}`);
    tabRoutes.push(route);
  }

  for (const definition of PAGE_DEFINITIONS) {
    const blocks = [
      markdown(`# ${definition.title}\n\n${definition.description}\n\n> 本页为只读基础表；不提供新增、修改或删除。`),
      table(definition),
    ];
    for (const block of blocks) {
      await request(`/api/uiSchemas:insertAdjacent/${definition.uid}?position=beforeEnd`, {
        method: 'POST', token, body: { schema: block, wrap: null },
      });
    }
  }

  const routeReadback = payloadRows((await request('/api/desktopRoutes:list?pageSize=500&sort=sort', { token })).payload);
  const parentForAcl = routeReadback.find((route) => route.type === 'page' && route.schemaUid === PAGE_UID);
  const tabsForAcl = routeReadback.filter((route) => route.type === 'tabs' && Number(route.parentId) === Number(parentForAcl?.id));
  const routeIdsForAcl = [parentForAcl?.id, ...tabsForAcl.map((route) => route.id)];
  if (routeIdsForAcl.length !== 5 || routeIdsForAcl.some((id) => !['number', 'string'].includes(typeof id))) {
    throw new Error('chat_page_acl_route_ids_invalid');
  }
  for (const role of AUDIENCE_ROLES) {
    const roleRecord = payloadData((await request(`/api/roles:get/${encodeURIComponent(role)}?appends=desktopRoutes`, { token })).payload);
    const existingIds = (roleRecord?.desktopRoutes ?? []).map((route) => route.id);
    await request(`/api/roles/${encodeURIComponent(role)}/desktopRoutes:set`, {
      method: 'POST', token, body: [...new Set([...existingIds, parentForAcl.id])],
    });
  }
  for (const role of EXCLUDED_ROLES) {
    const roleRecord = payloadData((await request(`/api/roles:get/${encodeURIComponent(role)}?appends=desktopRoutes`, { token })).payload);
    const retainedIds = (roleRecord?.desktopRoutes ?? []).map((route) => route.id).filter((id) => !routeIdsForAcl.includes(id));
    await request(`/api/roles/${encodeURIComponent(role)}/desktopRoutes:set`, { method: 'POST', token, body: retainedIds });
  }

  const after = await readLive(token);
  const parentAfter = after.routes.find((route) => route.type === 'page' && route.schemaUid === PAGE_UID);
  const tabsAfter = after.routes
    .filter((route) => route.type === 'tabs' && Number(route.parentId) === Number(parentAfter?.id))
    .sort((left, right) => Number(left.sort ?? 0) - Number(right.sort ?? 0));
  if (!parentAfter || parentAfter.title !== PAGE_TITLE || parentAfter.hideInMenu !== false || tabsAfter.length !== 4) throw new Error('chat_page_route_readback_failed');
  if (tabsAfter.map((route) => route.title).join('|') !== PAGE_DEFINITIONS.map((item) => item.title).join('|')) throw new Error('chat_page_tab_order_failed');
  if (after.counts.some((count, index) => count.formal !== 0 || count.test !== PAGE_DEFINITIONS[index].expectedTestCount)) throw new Error('chat_page_changed_records');
  for (let index = 0; index < PAGE_DEFINITIONS.length; index += 1) validateGrid(after.schemas[index + 1], PAGE_DEFINITIONS[index]);
  const finalRouteIds = new Set([parentAfter.id, ...tabsAfter.map((route) => route.id)]);
  const roleMaps = payloadRows((await request('/api/rolesDesktopRoutes:list?pageSize=500', { token })).payload)
    .filter((row) => finalRouteIds.has(row.desktopRouteId));
  for (const role of AUDIENCE_ROLES) {
    if (roleMaps.filter((row) => row.roleName === role).length !== 5) throw new Error(`chat_page_role_map_failed:${role}`);
  }
  if (roleMaps.some((row) => EXCLUDED_ROLES.includes(row.roleName))) throw new Error('chat_page_unapproved_role_visible');

  const evidence = {
    result: 'PASS',
    environment: 'isolated-staging',
    completed_at: new Date().toISOString(),
    page: { title: PAGE_TITLE, route: `/admin/${PAGE_UID}`, page_uid: PAGE_UID, parent_route_id: parentAfter.id },
    tabs: PAGE_DEFINITIONS.map((definition, index) => ({
      key: definition.key,
      title: definition.title,
      grid_uid: definition.uid,
      route_id: tabsAfter[index].id,
      collection: definition.collection,
      visible_fields: definition.fields,
      schema_sha256: hash(after.schemas[index + 1]),
    })),
    counts: after.counts,
    roles: AUDIENCE_ROLES,
    route_role_maps: roleMaps.map((row) => ({ role_name: row.roleName, desktop_route_id: row.desktopRouteId })),
    guarantees: {
      top_level_visible: true,
      tab_count: 4,
      default_data_type: '正式记录',
      filter_available: true,
      create_edit_delete_absent: true,
      records_written: 0,
      data_permissions_changed: false,
      route_visibility_scoped: true,
      production_changed: false,
    },
    secrets_recorded: false,
  };
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(resolve(evidenceDir, 'unit3-chat-page.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  console.log(JSON.stringify(evidence, null, 2));
} catch (error) {
  if (created.parentRouteId !== null) {
    await request(`/api/desktopRoutes:destroy?filterByTk=${encodeURIComponent(created.parentRouteId)}`, { method: 'POST', token, body: {}, allowError: true });
  }
  for (const schemaUid of [...created.schemas].reverse()) {
    await request(`/api/uiSchemas:remove/${encodeURIComponent(schemaUid)}`, { method: 'POST', token, body: {}, allowError: true });
  }
  throw error;
}
