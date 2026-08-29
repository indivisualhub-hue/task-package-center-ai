import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAT_COLLECTIONS } from '../src/contract.mjs';
import { adminToken, listAll, payloadRows, request } from '../src/nocobase.mjs';

const execute = process.argv.includes('--execute');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidenceDir = resolve(root, 'evidence');
const registryCollection = 'zt_ai_business_object_registry_v01';
const threadId = '01a09999-0000-0000-0000-000000000001';
const expectedBatches = new Set([
  'MTE15-U2-TEST-BATCH-A-20260830',
  'MTE15-U2-TEST-BATCH-B-20260830',
  'MTE15-U2-TEST-BATCH-C-CONFLICT-20260830',
]);
const firstBatch = 'MTE15-U2-TEST-BATCH-A-20260830';
const expectedR2Key = 'middle-platform/conversations/01a09999-0000-0000-0000-000000000001/cbff5c6786a3d34a533f92d2de5e5effdd07f040c0e1785a5f83440eb55aea69/synthetic-attachment.txt';
const expectedAssetSha = 'cbff5c6786a3d34a533f92d2de5e5effdd07f040c0e1785a5f83440eb55aea69';
const expectedAssetBytes = 73;
const keyword = '紫藤验收词';

const definitions = Object.fromEntries(CHAT_COLLECTIONS.map((item) => [item.objectType, item]));
const collections = {
  conversations: definitions.conversation_memory.name,
  messages: definitions.message_memory.name,
  attachments: definitions.attachment_memory.name,
  ledgers: definitions.ingest_ledger_memory.name,
};

const fields = {
  conversations: ['id', 'data_type', 'conversation_key', 'source_thread_ref', 'first_ingest_batch'],
  messages: ['id', 'data_type', 'message_key', 'conversation_key', 'source_message_id', 'visible_original_text', 'original_sha256', 'first_ingest_batch'],
  attachments: ['id', 'data_type', 'asset_key', 'message_key', 'source_attachment_id', 'bytes', 'sha256', 'r2_object_key', 'first_ingest_batch'],
  ledgers: ['id', 'data_type', 'ingest_key', 'conversation_key', 'source_thread_ref', 'status'],
};

const sha256 = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function r2(body) {
  const output = execFileSync('python3', [resolve(root, 'scripts/r2_bridge.py')], {
    input: JSON.stringify(body),
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const result = JSON.parse(output);
  if (result.ok !== true) throw new Error(`r2_${body.operation}_failed:${result.code ?? 'unknown'}`);
  return result;
}

async function countRows(token, collection, filter) {
  const params = new URLSearchParams({ page: '1', pageSize: '1', fields: 'id' });
  if (filter) params.set('filter', JSON.stringify(filter));
  const response = await request(`/api/${collection}:list?${params}`, { token });
  const meta = response.payload?.meta ?? response.payload?.data?.meta ?? {};
  const count = Number(meta.count ?? meta.total ?? payloadRows(response.payload).length);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error(`row_count_invalid:${collection}`);
  return count;
}

async function exactRows(token) {
  const [conversations, messages, attachments, ledgers] = await Promise.all([
    listAll(token, collections.conversations, fields.conversations, { sort: 'id' }),
    listAll(token, collections.messages, fields.messages, { sort: 'id' }),
    listAll(token, collections.attachments, fields.attachments, { sort: 'id' }),
    listAll(token, collections.ledgers, fields.ledgers, { sort: 'id' }),
  ]);
  return { conversations, messages, attachments, ledgers };
}

function validateScope(rows) {
  if (rows.conversations.length !== 1 || rows.messages.length !== 8 || rows.attachments.length !== 1 || rows.ledgers.length !== 3) {
    throw new Error(`unexpected_test_counts:${JSON.stringify(Object.fromEntries(Object.entries(rows).map(([name, values]) => [name, values.length])))}`);
  }
  const conversation = rows.conversations[0];
  if (conversation.data_type !== '测试记录' || conversation.source_thread_ref !== threadId || conversation.first_ingest_batch !== firstBatch) {
    throw new Error('conversation_scope_mismatch');
  }
  if (rows.messages.some((row) => row.data_type !== '测试记录' || row.conversation_key !== conversation.conversation_key || row.first_ingest_batch !== firstBatch)) {
    throw new Error('message_scope_mismatch');
  }
  const messageKeys = new Set(rows.messages.map((row) => row.message_key));
  const attachment = rows.attachments[0];
  if (
    attachment.data_type !== '测试记录'
    || !messageKeys.has(attachment.message_key)
    || attachment.first_ingest_batch !== firstBatch
    || attachment.r2_object_key !== expectedR2Key
    || attachment.sha256 !== expectedAssetSha
    || Number(attachment.bytes) !== expectedAssetBytes
  ) throw new Error('attachment_scope_mismatch');
  if (
    rows.ledgers.some((row) => row.data_type !== '测试记录' || row.conversation_key !== conversation.conversation_key || row.source_thread_ref !== threadId)
    || rows.ledgers.some((row) => !expectedBatches.has(row.ingest_key))
    || new Set(rows.ledgers.map((row) => row.ingest_key)).size !== expectedBatches.size
  ) throw new Error('ledger_scope_mismatch');
  const keywordHits = rows.messages.filter((row) => String(row.visible_original_text ?? '').includes(keyword)).length;
  if (keywordHits !== 2) throw new Error(`keyword_fixture_mismatch:${keywordHits}`);
  return { conversation, attachment, keywordHits };
}

async function registrySnapshot(token) {
  const registry = await listAll(token, registryCollection, ['id', 'object_type', 'collection_name', 'active', 'environment', 'registry_version']);
  const active = registry.filter((row) => row.active === true && row.environment === 'isolated_staging');
  if (active.length !== 9) throw new Error(`registry_active_count_mismatch:${active.length}`);
  const counts = {};
  for (const row of active.filter((item) => !CHAT_COLLECTIONS.some((definition) => definition.objectType === item.object_type))) {
    counts[row.object_type] = await countRows(token, row.collection_name);
  }
  if (counts.audit_logs !== 1075) throw new Error(`audit_baseline_mismatch:${counts.audit_logs}`);
  return {
    active_count: active.length,
    registry_versions: [...new Set(active.map((row) => row.registry_version))].sort(),
    non_chat_counts: counts,
  };
}

async function destroy(token, collection, id) {
  await request(`/api/${collection}:destroy/${encodeURIComponent(id)}`, { method: 'POST', token, body: {} });
}

const token = await adminToken();
const [rowsBefore, registryBefore, formalCounts] = await Promise.all([
  exactRows(token),
  registrySnapshot(token),
  Promise.all(Object.values(collections).map((collection) => countRows(token, collection, { data_type: '正式记录' }))),
]);
if (formalCounts.some((count) => count !== 0)) throw new Error(`formal_records_present:${JSON.stringify(formalCounts)}`);
const scope = validateScope(rowsBefore);
const r2Before = r2({ operation: 'verify', key: scope.attachment.r2_object_key });
if (r2Before.sha256 !== expectedAssetSha || Number(r2Before.bytes) !== expectedAssetBytes) throw new Error('r2_object_identity_mismatch');

const preflight = {
  result: 'PASS',
  mode: execute ? 'execute_requested' : 'dry_run',
  environment: 'isolated-staging',
  captured_at: new Date().toISOString(),
  exact_test_scope: {
    source_thread_ref: threadId,
    batches: [...expectedBatches].sort(),
    row_counts: Object.fromEntries(Object.entries(rowsBefore).map(([name, values]) => [name, values.length])),
    keyword_hits: scope.keywordHits,
    r2_object_key: scope.attachment.r2_object_key,
    r2_sha256: r2Before.sha256,
    r2_bytes: r2Before.bytes,
  },
  formal_row_counts: Object.fromEntries(Object.keys(collections).map((name, index) => [name, formalCounts[index]])),
  registry: registryBefore,
  target_ids_sha256: sha256(Object.fromEntries(Object.entries(rowsBefore).map(([name, values]) => [name, values.map((row) => row.id)]))),
  records_outside_exact_scope_to_delete: 0,
  production_changes: 0,
  secrets_recorded: false,
};

if (!execute) {
  console.log(JSON.stringify(preflight, null, 2));
  process.exit(0);
}

const r2Delete = r2({ operation: 'delete_exact', key: scope.attachment.r2_object_key });
for (const row of rowsBefore.attachments) await destroy(token, collections.attachments, row.id);
for (const row of rowsBefore.messages) await destroy(token, collections.messages, row.id);
for (const row of rowsBefore.ledgers) await destroy(token, collections.ledgers, row.id);
for (const row of rowsBefore.conversations) await destroy(token, collections.conversations, row.id);

const [rowsAfter, registryAfter, r2After] = await Promise.all([
  exactRows(token),
  registrySnapshot(token),
  Promise.resolve(r2({ operation: 'verify_absent', key: scope.attachment.r2_object_key })),
]);
if (Object.values(rowsAfter).some((rows) => rows.length !== 0)) throw new Error('chat_rows_not_empty_after_cleanup');
if (JSON.stringify(registryAfter.non_chat_counts) !== JSON.stringify(registryBefore.non_chat_counts)) throw new Error('non_chat_count_drift');
if (registryAfter.active_count !== registryBefore.active_count) throw new Error('registry_count_drift');

const result = {
  result: 'PASS',
  unit: 'test_cleanup',
  environment: 'isolated-staging',
  completed_at: new Date().toISOString(),
  preflight,
  deleted: {
    exact_test_rows: Object.fromEntries(Object.entries(rowsBefore).map(([name, values]) => [name, values.length])),
    r2_object: { deleted: r2Delete.deleted === true, terminal_absent: r2After.terminal_absent === true },
  },
  final_chat_counts: Object.fromEntries(Object.keys(rowsAfter).map((name) => [name, 0])),
  retained: {
    active_business_objects: registryAfter.active_count,
    non_chat_counts: registryAfter.non_chat_counts,
    audit_logs: registryAfter.non_chat_counts.audit_logs,
  },
  guarantees: {
    formal_chat_records_deleted: 0,
    records_outside_exact_scope_deleted: 0,
    production_changes: 0,
    object_storage_terminal_absent: true,
  },
  secrets_recorded: false,
};
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(resolve(evidenceDir, 'unit4-test-cleanup.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify(result, null, 2));
