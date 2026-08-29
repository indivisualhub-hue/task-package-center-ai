import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

export const PARSER_VERSION = 'codex-visible-export-v1.0.0';
const THREAD_ID = /^01[a-z0-9]{6}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12}$/i;
const ALLOWED_ROLES = new Set(['user', 'assistant']);
const TEXT_TYPES = new Set(['text', 'input_text', 'output_text']);
const ATTACHMENT_TYPES = new Set(['attachment', 'input_file', 'file']);

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonical(value));
}

function exactString(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`invalid_${field}`);
  return value.trim();
}

function normalizedTime(value, field) {
  const time = new Date(exactString(value, field));
  if (Number.isNaN(time.valueOf())) throw new Error(`invalid_${field}`);
  return time.toISOString();
}

function visibleBlocks(message) {
  const source = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
  if (!Array.isArray(source)) throw new Error(`invalid_message_content:${message.id ?? 'unknown'}`);
  const accepted = [];
  const attachments = [];
  for (let index = 0; index < source.length; index += 1) {
    const block = source[index];
    if (!block || typeof block !== 'object' || Array.isArray(block)) continue;
    if (TEXT_TYPES.has(block.type)) {
      const text = typeof block.text === 'string' ? block.text : typeof block.content === 'string' ? block.content : null;
      if (text == null) throw new Error(`invalid_text_block:${message.id}:${index}`);
      accepted.push({ type: 'text', text });
      continue;
    }
    if (ATTACHMENT_TYPES.has(block.type)) {
      const path = exactString(block.path, `attachment_path:${message.id}:${index}`);
      const id = exactString(block.id ?? block.attachment_id, `attachment_id:${message.id}:${index}`);
      const filename = exactString(block.filename ?? block.name, `attachment_filename:${message.id}:${index}`);
      const mime = exactString(block.mime ?? block.mime_type ?? 'application/octet-stream', `attachment_mime:${message.id}:${index}`);
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > 10 * 1024 * 1024) throw new Error(`attachment_file_rejected:${message.id}:${index}`);
      const bytes = readFileSync(path);
      attachments.push({ id, path, filename, mime, bytes, sha256: sha256(bytes), sequence: attachments.length + 1 });
      accepted.push({ type: 'attachment', id, filename, mime, bytes: bytes.length, sha256: sha256(bytes) });
    }
  }
  return { accepted, attachments };
}

export function parseCodexVisibleExport(raw, { expectedThreadId, batchKey, dataType = '测试记录' }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid_export_root');
  const thread = raw.thread;
  if (!thread || typeof thread !== 'object' || Array.isArray(thread)) throw new Error('invalid_thread');
  const threadId = exactString(thread.id, 'thread_id');
  if (!THREAD_ID.test(threadId) || threadId !== expectedThreadId) throw new Error('thread_id_mismatch');
  if (!['正式记录', '测试记录'].includes(dataType)) throw new Error('invalid_data_type');
  const exactBatch = exactString(batchKey, 'batch_key');
  const sourceMessages = Array.isArray(raw.messages) ? raw.messages : [];
  const skipped = [];
  const messages = [];
  const attachments = [];
  const seenIds = new Set();
  const seenSequences = new Set();

  for (const source of sourceMessages) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    if (!ALLOWED_ROLES.has(source.role)) {
      skipped.push({ id: source.id ?? null, role: source.role ?? null, reason: 'role_not_visible_user_or_assistant' });
      continue;
    }
    const sourceId = exactString(source.id, 'source_message_id');
    const sequence = Number(source.sequence);
    if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error(`invalid_sequence:${sourceId}`);
    if (seenIds.has(sourceId)) throw new Error(`duplicate_source_message_id:${sourceId}`);
    if (seenSequences.has(sequence)) throw new Error(`duplicate_source_sequence:${sequence}`);
    seenIds.add(sourceId);
    seenSequences.add(sequence);
    const blocks = visibleBlocks(source);
    const searchableText = blocks.accepted.filter((block) => block.type === 'text').map((block) => block.text).join('\n');
    if (!searchableText && blocks.attachments.length === 0) throw new Error(`visible_message_empty:${sourceId}`);
    const visibleJson = canonicalJson(blocks.accepted);
    const messageKey = `codex:${threadId}:${sourceId}`;
    messages.push({
      data_type: dataType,
      message_key: messageKey,
      conversation_key: `codex:${threadId}`,
      source_message_id: sourceId,
      source_sequence: sequence,
      source_occurred_at: normalizedTime(source.created_at, `message_time:${sourceId}`),
      role: source.role,
      phase: typeof source.phase === 'string' && source.phase.trim() ? source.phase.trim() : null,
      visible_original_text: searchableText,
      original_visible_content_json: visibleJson,
      content_bytes: Buffer.byteLength(searchableText, 'utf8'),
      original_sha256: sha256(visibleJson),
      first_ingest_batch: exactBatch,
    });
    for (const attachment of blocks.attachments) {
      const assetKey = `codex:${threadId}:${sourceId}:${attachment.id}`;
      attachments.push({
        data_type: dataType,
        asset_key: assetKey,
        message_key: messageKey,
        source_attachment_id: attachment.id,
        message_sequence: attachment.sequence,
        original_filename: attachment.filename,
        mime: attachment.mime,
        bytes: attachment.bytes.length,
        sha256: attachment.sha256,
        r2_object_key: `middle-platform/conversations/${encodeURIComponent(threadId)}/${encodeURIComponent(attachment.sha256)}/${encodeURIComponent(attachment.filename)}`,
        first_ingest_batch: exactBatch,
        local_path: attachment.path,
      });
    }
  }

  messages.sort((left, right) => left.source_sequence - right.source_sequence);
  if (messages.length === 0) throw new Error('no_visible_messages');
  const conversation = {
    data_type: dataType,
    conversation_key: `codex:${threadId}`,
    source_system: exactString(thread.source_system ?? 'Codex Desktop', 'source_system'),
    account_range_alias: exactString(thread.account_range_alias ?? 'codex-local', 'account_range_alias'),
    source_thread_ref: threadId,
    title: typeof thread.title === 'string' && thread.title.trim() ? thread.title.trim() : null,
    manual_archive_confirmation: thread.archive_confirmed === true ? '已确认' : '未确认',
    ingest_status: '已导入',
    first_ingest_batch: exactBatch,
  };
  const withoutBatch = ({ first_ingest_batch, ...item }) => item;
  const canonicalPayload = {
    conversation: withoutBatch(conversation),
    messages: messages.map(withoutBatch),
    attachments: attachments.map(({ local_path, ...item }) => withoutBatch(item)),
  };
  return {
    parser_version: PARSER_VERSION,
    thread_id: threadId,
    conversation,
    messages,
    attachments,
    skipped,
    canonical_sha256: sha256(canonicalJson(canonicalPayload)),
  };
}

export function compareImmutable(existing, expected, fields, identity) {
  const conflicts = [];
  for (const field of fields) {
    const left = existing?.[field] ?? null;
    const right = expected?.[field] ?? null;
    if (left !== right) conflicts.push({ identity, field, existing: left, incoming: right });
  }
  return conflicts;
}

export function keywordHitCount(messages, keyword) {
  const value = exactString(keyword, 'keyword');
  return messages.filter((message) => message.visible_original_text.includes(value)).length;
}
