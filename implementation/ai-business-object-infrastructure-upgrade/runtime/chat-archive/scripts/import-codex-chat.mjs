import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareImmutable,
  parseCodexVisibleExport,
  sha256,
} from '../src/importer.mjs';
import { adminToken, DATA_ENVIRONMENT, listAll, payloadData, request } from '../src/nocobase.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidenceDir = resolve(root, 'evidence');
const collections = {
  conversations: 'zt_chat_v01_conversations',
  messages: 'zt_chat_v01_messages',
  attachments: 'zt_chat_v01_assets',
  ledgers: 'zt_chat_v01_ingest_ledger',
};

function argsOf(argv) {
  const result = { execute: false, dataType: '测试记录' };
  for (let index = 0; index < argv.length; index += 1) {
    const part = argv[index];
    if (part === '--execute') result.execute = true;
    else if (part === '--source') result.source = argv[++index];
    else if (part === '--thread-id') result.threadId = argv[++index];
    else if (part === '--batch') result.batch = argv[++index];
    else if (part === '--plane-ref') result.planeRef = argv[++index];
    else if (part === '--evidence-ref') result.evidenceRef = argv[++index];
    else if (part === '--data-type') result.dataType = argv[++index];
    else throw new Error(`unknown_argument:${part}`);
  }
  for (const field of ['source', 'threadId', 'batch', 'planeRef', 'evidenceRef']) {
    if (typeof result[field] !== 'string' || !result[field].trim()) throw new Error(`missing_${field}`);
  }
  return result;
}

function r2(requestBody) {
  const output = execFileSync('python3', [resolve(root, 'scripts/r2_bridge.py')], {
    input: JSON.stringify(requestBody),
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const result = JSON.parse(output);
  if (result.ok !== true) throw new Error(`r2_bridge_failed:${result.code ?? 'unknown'}`);
  return result;
}

const identityFields = {
  conversation: ['data_type', 'conversation_key', 'source_system', 'account_range_alias', 'source_thread_ref', 'title', 'manual_archive_confirmation', 'ingest_status'],
  message: ['data_type', 'message_key', 'conversation_key', 'source_message_id', 'source_sequence', 'source_occurred_at', 'role', 'phase', 'visible_original_text', 'original_visible_content_json', 'content_bytes', 'original_sha256'],
  attachment: ['data_type', 'asset_key', 'message_key', 'source_attachment_id', 'message_sequence', 'original_filename', 'mime', 'bytes', 'sha256', 'r2_object_key'],
};

function exactMap(rows, key, label) {
  const result = new Map();
  for (const row of rows) {
    if (result.has(row[key])) throw new Error(`duplicate_live_identity:${label}:${row[key]}`);
    result.set(row[key], row);
  }
  return result;
}

async function create(token, collection, body) {
  const response = await request(`/api/${collection}:create`, { method: 'POST', token, body });
  const row = payloadData(response.payload);
  if (!row?.id) throw new Error(`create_id_missing:${collection}`);
  return row;
}

async function update(token, collection, id, body) {
  await request(`/api/${collection}:update/${encodeURIComponent(id)}`, { method: 'POST', token, body });
}

function legacyLedgerCompatibility(startedAt) {
  return {
    source_checkpoint_ref: parsed.thread_id,
    source_checkpoint_at: startedAt,
    canonical_bytes: sourceBytes.length,
    source_scope: JSON.stringify({ thread_id: parsed.thread_id, visible_content_only: true }),
  };
}

const options = argsOf(process.argv.slice(2));
const sourcePath = resolve(options.source);
const sourceBytes = readFileSync(sourcePath);
const sourceSha = sha256(sourceBytes);
const sourceRaw = JSON.parse(sourceBytes.toString('utf8'));
for (const message of Array.isArray(sourceRaw.messages) ? sourceRaw.messages : []) {
  for (const block of Array.isArray(message?.content) ? message.content : []) {
    if (block && typeof block.path === 'string' && !isAbsolute(block.path)) block.path = resolve(dirname(sourcePath), block.path);
  }
}
const parsed = parseCodexVisibleExport(sourceRaw, {
  expectedThreadId: options.threadId,
  batchKey: options.batch,
  dataType: options.dataType,
});
const token = await adminToken();

const [liveConversations, liveMessages, liveAttachments, liveLedgers] = await Promise.all([
  listAll(token, collections.conversations, ['id', ...identityFields.conversation, 'first_ingest_batch', 'createdAt', 'updatedAt']),
  listAll(token, collections.messages, ['id', ...identityFields.message, 'first_ingest_batch', 'createdAt', 'updatedAt']),
  listAll(token, collections.attachments, ['id', ...identityFields.attachment, 'first_ingest_batch', 'createdAt', 'updatedAt']),
  listAll(token, collections.ledgers, ['id', 'data_type', 'ingest_key', 'conversation_key', 'source_system', 'source_thread_ref', 'source_file_sha256', 'source_file_bytes', 'parser_version', 'plane_approval_ref', 'expected_count', 'written_count', 'deduplicated_count', 'failed_count', 'attachment_count', 'status', 'failure_summary', 'canonical_sha256', 'started_at', 'completed_at', 'evidence_reference', 'createdAt', 'updatedAt']),
]);

const ledgerByKey = exactMap(liveLedgers, 'ingest_key', 'ledger');
const existingLedger = ledgerByKey.get(options.batch);
if (existingLedger) {
  const conflicts = compareImmutable(existingLedger, {
    data_type: options.dataType,
    ingest_key: options.batch,
    conversation_key: parsed.conversation.conversation_key,
    source_system: parsed.conversation.source_system,
    source_thread_ref: parsed.thread_id,
    source_file_sha256: sourceSha,
    source_file_bytes: sourceBytes.length,
    parser_version: parsed.parser_version,
    plane_approval_ref: options.planeRef,
    expected_count: parsed.messages.length,
    attachment_count: parsed.attachments.length,
    canonical_sha256: parsed.canonical_sha256,
    evidence_reference: options.evidenceRef,
  }, [
    'data_type', 'ingest_key', 'conversation_key', 'source_system', 'source_thread_ref',
    'source_file_sha256', 'source_file_bytes', 'parser_version', 'plane_approval_ref',
    'expected_count', 'attachment_count', 'canonical_sha256', 'evidence_reference',
  ], options.batch);
  if (conflicts.length || existingLedger.status !== 'completed') throw new Error(`batch_identity_conflict:${JSON.stringify(conflicts)}`);
  console.log(JSON.stringify({
    result: 'PASS', mode: options.execute ? 'execute_replay' : 'dry_run_replay', replay: 'same_batch_exact',
    thread_id: parsed.thread_id, batch: options.batch, records_created: 0, attachment_objects_created: 0,
    ledger_id: existingLedger.id, secrets_recorded: false,
  }, null, 2));
  process.exit(0);
}

const conversationByKey = exactMap(liveConversations, 'conversation_key', 'conversation');
const messageByKey = exactMap(liveMessages, 'message_key', 'message');
const messageBySource = exactMap(liveMessages, 'source_message_id', 'source_message');
const attachmentByKey = exactMap(liveAttachments, 'asset_key', 'attachment');
const attachmentBySource = exactMap(liveAttachments, 'source_attachment_id', 'source_attachment');
const conflicts = [];

const existingConversation = conversationByKey.get(parsed.conversation.conversation_key);
if (existingConversation) conflicts.push(...compareImmutable(existingConversation, parsed.conversation, identityFields.conversation, parsed.conversation.conversation_key));

for (const message of parsed.messages) {
  const byKey = messageByKey.get(message.message_key);
  const bySource = messageBySource.get(message.source_message_id);
  if (byKey) conflicts.push(...compareImmutable(byKey, message, identityFields.message, message.message_key));
  if (bySource && bySource.message_key !== message.message_key) conflicts.push({ identity: message.source_message_id, field: 'message_key', existing: bySource.message_key, incoming: message.message_key });
}
for (const attachment of parsed.attachments) {
  const byKey = attachmentByKey.get(attachment.asset_key);
  const bySource = attachmentBySource.get(attachment.source_attachment_id);
  if (byKey) conflicts.push(...compareImmutable(byKey, attachment, identityFields.attachment, attachment.asset_key));
  if (bySource && bySource.asset_key !== attachment.asset_key) conflicts.push({ identity: attachment.source_attachment_id, field: 'asset_key', existing: bySource.asset_key, incoming: attachment.asset_key });
}

const toCreate = {
  conversation: existingConversation ? 0 : 1,
  messages: parsed.messages.filter((message) => !messageByKey.has(message.message_key)).length,
  attachments: parsed.attachments.filter((attachment) => !attachmentByKey.has(attachment.asset_key)).length,
  ledger: 1,
};
const dryRun = {
  result: conflicts.length ? 'CONFLICT' : 'PASS',
  mode: options.execute ? 'execute_requested' : 'dry_run',
  environment: DATA_ENVIRONMENT,
  source_file: basename(sourcePath),
  source_file_sha256: sourceSha,
  source_file_bytes: sourceBytes.length,
  thread_id: parsed.thread_id,
  batch: options.batch,
  data_type: options.dataType,
  parser_version: parsed.parser_version,
  visible_messages: parsed.messages.length,
  visible_attachments: parsed.attachments.length,
  skipped_non_visible_items: parsed.skipped.length,
  canonical_sha256: parsed.canonical_sha256,
  existing: {
    conversation: existingConversation ? 1 : 0,
    messages: parsed.messages.length - toCreate.messages,
    attachments: parsed.attachments.length - toCreate.attachments,
  },
  planned_create: toCreate,
  conflicts,
  zero_write: !options.execute,
  production_record_creates: options.execute && DATA_ENVIRONMENT === 'production'
    ? Object.values(toCreate).reduce((total, count) => total + count, 0)
    : 0,
  secrets_recorded: false,
};
if (!options.execute) {
  console.log(JSON.stringify(dryRun, null, 2));
  process.exit(conflicts.length ? 2 : 0);
}

let conversation = existingConversation;
if (conflicts.length) {
  if (conversation) {
    const conflictTime = new Date().toISOString();
    await create(token, collections.ledgers, {
      data_type: options.dataType,
      ingest_key: options.batch,
      conversation_ref: conversation.conversation_key,
      source_system: parsed.conversation.source_system,
      source_thread_ref: parsed.thread_id,
      source_file_sha256: sourceSha,
      source_file_bytes: sourceBytes.length,
      parser_version: parsed.parser_version,
      plane_approval_ref: options.planeRef,
      expected_count: parsed.messages.length,
      written_count: 0,
      deduplicated_count: parsed.messages.length - toCreate.messages,
      failed_count: conflicts.length,
      attachment_count: parsed.attachments.length,
      status: 'conflict',
      failure_summary: JSON.stringify(conflicts).slice(0, 7_500),
      canonical_sha256: parsed.canonical_sha256,
      started_at: conflictTime,
      completed_at: conflictTime,
      evidence_reference: options.evidenceRef,
      ...legacyLedgerCompatibility(conflictTime),
    });
  }
  console.log(JSON.stringify({ ...dryRun, mode: 'execute_conflict_stopped', old_content_unchanged: true, ledger_created: Boolean(conversation) }, null, 2));
  process.exit(2);
}

if (!conversation) {
  conversation = await create(token, collections.conversations, parsed.conversation);
}

const startedAt = new Date().toISOString();
const ledger = await create(token, collections.ledgers, {
  data_type: options.dataType,
  ingest_key: options.batch,
  conversation_ref: parsed.conversation.conversation_key,
  source_system: parsed.conversation.source_system,
  source_thread_ref: parsed.thread_id,
  source_file_sha256: sourceSha,
  source_file_bytes: sourceBytes.length,
  parser_version: parsed.parser_version,
  plane_approval_ref: options.planeRef,
  expected_count: parsed.messages.length,
  written_count: 0,
  deduplicated_count: parsed.messages.length - toCreate.messages,
  failed_count: 0,
  attachment_count: parsed.attachments.length,
  status: 'running',
  failure_summary: null,
  canonical_sha256: parsed.canonical_sha256,
  started_at: startedAt,
  completed_at: null,
  evidence_reference: options.evidenceRef,
  ...legacyLedgerCompatibility(startedAt),
});

const storageReceipts = [];
let writtenMessages = 0;
let writtenAttachments = 0;
try {
  for (const attachment of parsed.attachments) {
    const bytes = readFileSync(attachment.local_path);
    storageReceipts.push(r2({
      operation: 'put_if_absent',
      key: attachment.r2_object_key,
      body_base64: bytes.toString('base64'),
      bytes: attachment.bytes,
      sha256: attachment.sha256,
      mime: attachment.mime,
      data_type: options.dataType,
    }));
  }
  for (const message of parsed.messages) {
    if (messageByKey.has(message.message_key)) continue;
    const body = { ...message, conversation_ref: message.conversation_key };
    delete body.conversation_key;
    await create(token, collections.messages, body);
    writtenMessages += 1;
  }
  for (const attachment of parsed.attachments) {
    if (attachmentByKey.has(attachment.asset_key)) continue;
    const body = { ...attachment, message_ref: attachment.message_key };
    delete body.message_key;
    delete body.local_path;
    await create(token, collections.attachments, body);
    writtenAttachments += 1;
  }
  const completedAt = new Date().toISOString();
  await update(token, collections.ledgers, ledger.id, {
    written_count: writtenMessages,
    deduplicated_count: parsed.messages.length - writtenMessages,
    failed_count: 0,
    status: 'completed',
    completed_at: completedAt,
  });
} catch (error) {
  await update(token, collections.ledgers, ledger.id, {
    written_count: writtenMessages,
    deduplicated_count: parsed.messages.length - writtenMessages,
    failed_count: Math.max(1, parsed.messages.length - writtenMessages),
    status: 'failed',
    failure_summary: String(error?.message ?? error).slice(0, 7_500),
    completed_at: new Date().toISOString(),
  });
  throw error;
}

const [afterConversations, afterMessages, afterAttachments, afterLedgers] = await Promise.all([
  listAll(token, collections.conversations, ['id', 'conversation_key', 'data_type']),
  listAll(token, collections.messages, ['id', 'message_key', 'source_message_id', 'original_sha256', 'data_type']),
  listAll(token, collections.attachments, ['id', 'asset_key', 'source_attachment_id', 'r2_object_key', 'sha256', 'data_type']),
  listAll(token, collections.ledgers, ['id', 'ingest_key', 'status', 'written_count', 'deduplicated_count', 'failed_count', 'data_type']),
]);
const finalLedger = afterLedgers.find((row) => row.ingest_key === options.batch);
if (!finalLedger || finalLedger.status !== 'completed') throw new Error('ledger_completion_readback_failed');
for (const message of parsed.messages) {
  const row = afterMessages.find((item) => item.message_key === message.message_key);
  if (!row || row.original_sha256 !== message.original_sha256) throw new Error(`message_readback_failed:${message.message_key}`);
}
for (const attachment of parsed.attachments) {
  const row = afterAttachments.find((item) => item.asset_key === attachment.asset_key);
  if (!row || row.sha256 !== attachment.sha256) throw new Error(`attachment_readback_failed:${attachment.asset_key}`);
  const receipt = r2({ operation: 'verify', key: attachment.r2_object_key });
  if (receipt.sha256 !== attachment.sha256 || receipt.bytes !== attachment.bytes) throw new Error(`attachment_storage_readback_failed:${attachment.asset_key}`);
}

const result = {
  result: 'PASS',
  mode: 'execute',
  environment: DATA_ENVIRONMENT,
  thread_id: parsed.thread_id,
  batch: options.batch,
  data_type: options.dataType,
  source_file_sha256: sourceSha,
  source_file_bytes: sourceBytes.length,
  canonical_sha256: parsed.canonical_sha256,
  visible_messages: parsed.messages.length,
  visible_attachments: parsed.attachments.length,
  skipped_non_visible_items: parsed.skipped.length,
  created: { conversation: toCreate.conversation, messages: writtenMessages, attachments: writtenAttachments, ledger: 1 },
  deduplicated_messages: parsed.messages.length - writtenMessages,
  storage: storageReceipts.map(({ key, bytes, sha256: digest, created }) => ({ key, bytes, sha256: digest, created })),
  readback_counts: {
    conversations: afterConversations.filter((row) => row.data_type === options.dataType).length,
    messages: afterMessages.filter((row) => row.data_type === options.dataType).length,
    attachments: afterAttachments.filter((row) => row.data_type === options.dataType).length,
    ledgers: afterLedgers.filter((row) => row.data_type === options.dataType).length,
  },
  ordinary_ai_write_exposed: false,
  production_record_creates: DATA_ENVIRONMENT === 'production'
    ? toCreate.conversation + writtenMessages + writtenAttachments + 1
    : 0,
  secrets_recorded: false,
};
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(resolve(evidenceDir, `import-${options.batch.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify(result, null, 2));
