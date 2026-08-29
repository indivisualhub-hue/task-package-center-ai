import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT_COLLECTIONS, CHAT_OBJECT_TYPES, contractSummary } from '../src/contract.mjs';

test('four-table contract contains every approved field and only RESTRICT relations', () => {
  assert.deepEqual(CHAT_OBJECT_TYPES, [
    'conversation_memory', 'message_memory', 'attachment_memory', 'ingest_ledger_memory',
  ]);
  const byType = Object.fromEntries(CHAT_COLLECTIONS.map((definition) => [definition.objectType, definition]));
  for (const field of ['data_type', 'conversation_key', 'source_thread_ref', 'first_ingest_batch']) {
    assert.ok(byType.conversation_memory.fields.some((item) => item.name === field));
  }
  for (const field of ['source_message_id', 'source_occurred_at', 'phase', 'visible_original_text', 'original_visible_content_json', 'content_bytes', 'original_sha256']) {
    assert.ok(byType.message_memory.fields.some((item) => item.name === field));
  }
  for (const field of ['source_attachment_id', 'message_sequence', 'original_filename', 'mime', 'bytes', 'sha256', 'r2_object_key']) {
    assert.ok(byType.attachment_memory.fields.some((item) => item.name === field));
  }
  for (const field of ['source_file_sha256', 'source_file_bytes', 'parser_version', 'plane_approval_ref', 'attachment_count', 'failure_summary', 'canonical_sha256']) {
    assert.ok(byType.ingest_ledger_memory.fields.some((item) => item.name === field));
  }
  for (const relation of contractSummary().flatMap((item) => item.relations)) assert.equal(relation.on_delete, 'RESTRICT');
});

test('all tables separate formal and test records', () => {
  for (const definition of CHAT_COLLECTIONS) {
    const field = definition.fields.find((item) => item.name === 'data_type');
    assert.equal(field.defaultValue, '正式记录');
    assert.deepEqual(field.enum.map((item) => item.value), ['正式记录', '测试记录']);
  }
});
