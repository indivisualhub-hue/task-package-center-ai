import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCodexVisibleExport, sha256 } from '../src/importer.mjs';
import { adminToken, BASE_URL, DATA_ENVIRONMENT, listAll } from '../src/nocobase.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

function required(name) {
  const value = argument(name);
  if (typeof value !== 'string' || !value.trim()) throw new Error(`missing_${name.replace(/^--/, '')}`);
  return value;
}

function exactMap(rows, key, label) {
  const result = new Map();
  for (const row of rows) {
    if (result.has(row[key])) throw new Error(`duplicate_${label}:${row[key]}`);
    result.set(row[key], row);
  }
  return result;
}

function compare(actual, expected, fields, identity) {
  const mismatches = [];
  for (const field of fields) {
    if ((actual?.[field] ?? null) !== (expected?.[field] ?? null)) mismatches.push(`${identity}:${field}`);
  }
  return mismatches;
}

function verifyR2(key) {
  const output = execFileSync('python3', [resolve(root, 'scripts/r2_bridge.py')], {
    input: JSON.stringify({ operation: 'verify', key }),
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const result = JSON.parse(output);
  if (result.ok !== true) throw new Error(`r2_verify_failed:${key}`);
  return result;
}

const sourcePath = resolve(required('--source'));
const threadId = required('--thread-id');
const batch = required('--batch');
const planeRef = required('--plane-ref');
const evidenceRef = required('--evidence-ref');
const outputPath = resolve(required('--output'));
const sourceBytes = readFileSync(sourcePath);
const sourceRaw = JSON.parse(sourceBytes.toString('utf8'));
for (const message of Array.isArray(sourceRaw.messages) ? sourceRaw.messages : []) {
  for (const block of Array.isArray(message?.content) ? message.content : []) {
    if (block && typeof block.path === 'string' && !block.path.startsWith('/')) block.path = resolve(dirname(sourcePath), block.path);
  }
}
const parsed = parseCodexVisibleExport(sourceRaw, { expectedThreadId: threadId, batchKey: batch, dataType: '正式记录' });
if (DATA_ENVIRONMENT !== 'production' || !BASE_URL.includes('nocobase-app-production')) throw new Error('production_identity_failed');

const token = await adminToken();
const [conversations, messages, attachments, ledgers] = await Promise.all([
  listAll(token, 'zt_chat_v01_conversations', ['id', 'data_type', 'conversation_key', 'source_system', 'account_range_alias', 'source_thread_ref', 'title', 'manual_archive_confirmation', 'ingest_status', 'first_ingest_batch']),
  listAll(token, 'zt_chat_v01_messages', ['id', 'data_type', 'message_key', 'conversation_key', 'source_message_id', 'source_sequence', 'source_occurred_at', 'role', 'phase', 'content_bytes', 'original_sha256', 'first_ingest_batch']),
  listAll(token, 'zt_chat_v01_assets', ['id', 'data_type', 'asset_key', 'message_key', 'source_attachment_id', 'message_sequence', 'original_filename', 'mime', 'bytes', 'sha256', 'r2_object_key', 'first_ingest_batch']),
  listAll(token, 'zt_chat_v01_ingest_ledger', ['id', 'data_type', 'ingest_key', 'conversation_key', 'source_system', 'source_thread_ref', 'source_file_sha256', 'source_file_bytes', 'parser_version', 'plane_approval_ref', 'expected_count', 'written_count', 'deduplicated_count', 'failed_count', 'attachment_count', 'status', 'canonical_sha256', 'evidence_reference']),
]);

const formalConversations = conversations.filter((row) => row.data_type === '正式记录');
const formalMessages = messages.filter((row) => row.data_type === '正式记录');
const formalAttachments = attachments.filter((row) => row.data_type === '正式记录');
const formalLedgers = ledgers.filter((row) => row.data_type === '正式记录');
const messageMap = exactMap(formalMessages, 'message_key', 'message_key');
const attachmentMap = exactMap(formalAttachments, 'asset_key', 'asset_key');
const mismatches = [];

const conversation = formalConversations.find((row) => row.conversation_key === parsed.conversation.conversation_key);
mismatches.push(...compare(conversation, parsed.conversation, [
  'data_type', 'conversation_key', 'source_system', 'account_range_alias', 'source_thread_ref', 'title',
  'manual_archive_confirmation', 'ingest_status', 'first_ingest_batch',
], parsed.conversation.conversation_key));

for (const expected of parsed.messages) {
  mismatches.push(...compare(messageMap.get(expected.message_key), expected, [
    'data_type', 'message_key', 'conversation_key', 'source_message_id', 'source_sequence', 'source_occurred_at',
    'role', 'phase', 'content_bytes', 'original_sha256', 'first_ingest_batch',
  ], expected.message_key));
}

let storageBytes = 0;
for (const expected of parsed.attachments) {
  mismatches.push(...compare(attachmentMap.get(expected.asset_key), expected, [
    'data_type', 'asset_key', 'message_key', 'source_attachment_id', 'message_sequence', 'original_filename',
    'mime', 'bytes', 'sha256', 'r2_object_key', 'first_ingest_batch',
  ], expected.asset_key));
  const receipt = verifyR2(expected.r2_object_key);
  if (receipt.sha256 !== expected.sha256 || receipt.bytes !== expected.bytes) mismatches.push(`${expected.asset_key}:r2`);
  storageBytes += receipt.bytes;
}

const ledger = formalLedgers.find((row) => row.ingest_key === batch);
mismatches.push(...compare(ledger, {
  data_type: '正式记录',
  ingest_key: batch,
  conversation_key: parsed.conversation.conversation_key,
  source_system: parsed.conversation.source_system,
  source_thread_ref: threadId,
  source_file_sha256: sha256(sourceBytes),
  source_file_bytes: sourceBytes.length,
  parser_version: parsed.parser_version,
  plane_approval_ref: planeRef,
  expected_count: parsed.messages.length,
  written_count: parsed.messages.length,
  deduplicated_count: 0,
  failed_count: 0,
  attachment_count: parsed.attachments.length,
  status: 'completed',
  canonical_sha256: parsed.canonical_sha256,
  evidence_reference: evidenceRef,
}, [
  'data_type', 'ingest_key', 'conversation_key', 'source_system', 'source_thread_ref', 'source_file_sha256',
  'source_file_bytes', 'parser_version', 'plane_approval_ref', 'expected_count', 'written_count',
  'deduplicated_count', 'failed_count', 'attachment_count', 'status', 'canonical_sha256', 'evidence_reference',
], batch));

const counts = {
  conversations: formalConversations.length,
  messages: formalMessages.length,
  attachments: formalAttachments.length,
  ledgers: formalLedgers.length,
};
const expectedCounts = { conversations: 1, messages: parsed.messages.length, attachments: parsed.attachments.length, ledgers: 1 };
if (JSON.stringify(counts) !== JSON.stringify(expectedCounts)) mismatches.push('formal_counts');

const result = {
  result: mismatches.length === 0 ? 'PASS' : 'FAIL',
  verification_mode: 'independent_read_only',
  captured_at: new Date().toISOString(),
  environment: DATA_ENVIRONMENT,
  base_url: BASE_URL,
  thread_id: threadId,
  batch,
  source_file_sha256: sha256(sourceBytes),
  canonical_sha256: parsed.canonical_sha256,
  counts,
  roles: {
    user: formalMessages.filter((row) => row.role === 'user').length,
    assistant: formalMessages.filter((row) => row.role === 'assistant').length,
  },
  unique: {
    conversation_keys: new Set(formalConversations.map((row) => row.conversation_key)).size,
    message_keys: messageMap.size,
    source_message_ids: new Set(formalMessages.map((row) => row.source_message_id)).size,
    source_sequences: new Set(formalMessages.map((row) => row.source_sequence)).size,
    asset_keys: attachmentMap.size,
    source_attachment_ids: new Set(formalAttachments.map((row) => row.source_attachment_id)).size,
  },
  sequence: {
    minimum: Math.min(...formalMessages.map((row) => row.source_sequence)),
    maximum: Math.max(...formalMessages.map((row) => row.source_sequence)),
  },
  content_bytes: formalMessages.reduce((sum, row) => sum + row.content_bytes, 0),
  attachment_bytes: formalAttachments.reduce((sum, row) => sum + row.bytes, 0),
  storage: { verified_objects: parsed.attachments.length, verified_bytes: storageBytes },
  ledger: ledger ? {
    status: ledger.status,
    expected_count: ledger.expected_count,
    written_count: ledger.written_count,
    deduplicated_count: ledger.deduplicated_count,
    failed_count: ledger.failed_count,
    attachment_count: ledger.attachment_count,
  } : null,
  mismatches,
  database_writes: 0,
  storage_writes: 0,
  secrets_recorded: false,
};
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify(result, null, 2));
if (mismatches.length > 0) process.exit(2);
