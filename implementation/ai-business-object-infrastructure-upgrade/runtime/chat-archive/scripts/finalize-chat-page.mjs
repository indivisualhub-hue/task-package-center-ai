import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminToken, payloadData, payloadRows, request } from '../src/nocobase.mjs';

const execute = process.argv.includes('--execute');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidenceDir = resolve(root, 'evidence');
const grids = [
  ['ztchatconv01', 'zt_chat_v01_conversations', '会话表', '一段 Codex 任务对应一条会话。默认只显示正式记录；测试验收期间仅由受控管理员临时切换测试口径。'],
  ['ztchatmsg001', 'zt_chat_v01_messages', '消息表', '只保存用户与 AI 可见原文，不包含工具调用、工具返回、系统内容或隐藏推理。原文列最多显示三行，鼠标悬停可查看完整内容。'],
  ['ztchatatt001', 'zt_chat_v01_assets', '附件表', '附件仅供受控查看，本页没有新增、替换或删除入口。对象存储位置可读回，实体文件仍保持私有。'],
  ['ztchatled001', 'zt_chat_v01_ingest_ledger', '导入台账', '每一批导入都留存数量、去重、冲突与证据指针；台账不保存正文或附件内容。'],
];
const formalFilter = { data_type: { $eq: '正式记录' } };
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function findNode(node, predicate) {
  if (!node || typeof node !== 'object') return null;
  if (predicate(node)) return node;
  for (const child of Object.values(node.properties ?? {})) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
}

async function schema(token, uid) {
  const response = await request(`/api/uiSchemas:getJsonSchema/${encodeURIComponent(uid)}`, { token });
  return payloadData(response.payload);
}

async function countRows(token, collection) {
  const response = await request(`/api/${collection}:list?page=1&pageSize=1&fields=id`, { token });
  const meta = response.payload?.meta ?? response.payload?.data?.meta ?? {};
  return Number(meta.count ?? meta.total ?? payloadRows(response.payload).length);
}

const token = await adminToken();
const before = [];
for (const [gridUid, collection, title, description] of grids) {
  const rootSchema = await schema(token, gridUid);
  const provider = findNode(rootSchema, (node) => node['x-decorator'] === 'TableBlockProvider' && node['x-decorator-props']?.collection === collection);
  const filterAction = findNode(rootSchema, (node) => node['x-component'] === 'Filter.Action');
  const markdown = findNode(rootSchema, (node) => node['x-component'] === 'Markdown.Void');
  if (!provider?.['x-uid']) throw new Error(`table_provider_missing:${collection}`);
  if (!filterAction?.['x-uid'] || !markdown?.['x-uid']) throw new Error(`page_copy_node_missing:${collection}`);
  const count = await countRows(token, collection);
  if (count !== 0) throw new Error(`chat_table_not_empty:${collection}:${count}`);
  before.push({ gridUid, collection, title, description, rootSchema, provider, filterAction, markdown, count });
}

if (!execute) {
  console.log(JSON.stringify({
    result: 'PASS',
    mode: 'dry_run',
    planned: before.map((item) => ({ grid_uid: item.gridUid, collection: item.collection, provider_uid: item.provider['x-uid'], row_count: item.count })),
    filter: formalFilter,
    records_written: 0,
  }, null, 2));
  process.exit(0);
}

for (const item of before) {
  const patched = structuredClone(item.provider);
  patched['x-decorator-props'] = {
    ...(patched['x-decorator-props'] ?? {}),
    params: { ...(patched['x-decorator-props']?.params ?? {}), filter: formalFilter },
  };
  await request('/api/uiSchemas:patch', { method: 'POST', token, body: patched });
  const patchedFilter = structuredClone(item.filterAction);
  patchedFilter.title = '筛选（正式记录）';
  await request('/api/uiSchemas:patch', { method: 'POST', token, body: patchedFilter });
  const patchedMarkdown = structuredClone(item.markdown);
  patchedMarkdown['x-component-props'] = {
    ...(patchedMarkdown['x-component-props'] ?? {}),
    content: `# ${item.title}\n\n${item.description}\n\n> 本页为只读基础表；不提供新增、修改或删除。`,
  };
  await request('/api/uiSchemas:patch', { method: 'POST', token, body: patchedMarkdown });
}

const after = [];
for (const item of before) {
  const rootSchema = await schema(token, item.gridUid);
  const provider = findNode(rootSchema, (node) => node['x-uid'] === item.provider['x-uid']);
  const filterAction = findNode(rootSchema, (node) => node['x-uid'] === item.filterAction['x-uid']);
  const markdown = findNode(rootSchema, (node) => node['x-uid'] === item.markdown['x-uid']);
  if (JSON.stringify(provider?.['x-decorator-props']?.params?.filter) !== JSON.stringify(formalFilter)) {
    throw new Error(`formal_default_filter_readback_failed:${item.collection}`);
  }
  if (filterAction?.title !== '筛选（正式记录）' || !String(markdown?.['x-component-props']?.content ?? '').includes(item.description)) {
    throw new Error(`page_copy_readback_failed:${item.collection}`);
  }
  if (await countRows(token, item.collection) !== 0) throw new Error(`finalizer_changed_records:${item.collection}`);
  after.push({
    grid_uid: item.gridUid,
    collection: item.collection,
    provider_uid: item.provider['x-uid'],
    before_sha256: hash(item.provider),
    after_sha256: hash(provider),
    formal_filter: provider['x-decorator-props'].params.filter,
    filter_action_title: filterAction.title,
    markdown_sha256: hash(markdown['x-component-props'].content),
    row_count: 0,
  });
}

const evidence = {
  result: 'PASS',
  unit: 'page_formal_default_filter',
  environment: 'isolated-staging',
  completed_at: new Date().toISOString(),
  tables: after,
  guarantees: {
    default_scope: '正式记录',
    test_scope_switch: 'controlled_admin_during_test_acceptance_only',
    records_written: 0,
    permissions_changed: false,
    production_changed: false,
  },
  secrets_recorded: false,
};
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(resolve(evidenceDir, 'unit3-page-final-filter.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify(evidence, null, 2));
