import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compareImmutable, keywordHitCount, parseCodexVisibleExport } from '../src/importer.mjs';

const threadId = '01a00000-0000-0000-0000-000000000001';

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'chat-archive-test-'));
  const attachment = join(directory, 'safe.txt');
  writeFileSync(attachment, 'synthetic attachment only\n');
  return {
    thread: { id: threadId, title: '测试会话', source_system: 'Codex Desktop', account_range_alias: 'test', archive_confirmed: true },
    messages: [
      { id: 'm1', sequence: 1, created_at: '2026-08-30T00:00:00Z', role: 'user', content: [{ type: 'text', text: '唯一关键词 在这里' }] },
      { id: 'tool1', sequence: 2, created_at: '2026-08-30T00:00:01Z', role: 'tool', content: [{ type: 'text', text: '不得保存' }] },
      { id: 'm2', sequence: 3, created_at: '2026-08-30T00:00:02Z', role: 'assistant', phase: 'final', content: [{ type: 'text', text: '第二次 唯一关键词' }, { type: 'attachment', id: 'a1', path: attachment, filename: 'safe.txt', mime: 'text/plain' }] },
    ],
  };
}

test('parser accepts one exact thread and stores only visible user/assistant content', () => {
  const parsed = parseCodexVisibleExport(fixture(), { expectedThreadId: threadId, batchKey: 'test-batch-1' });
  assert.equal(parsed.messages.length, 2);
  assert.equal(parsed.attachments.length, 1);
  assert.equal(parsed.skipped.length, 1);
  assert.equal(parsed.skipped[0].role, 'tool');
  assert.equal(keywordHitCount(parsed.messages, '唯一关键词'), 2);
  assert.ok(parsed.messages.every((message) => !message.visible_original_text.includes('不得保存')));
});

test('same identity with changed content reports a conflict', () => {
  const parsed = parseCodexVisibleExport(fixture(), { expectedThreadId: threadId, batchKey: 'test-batch-1' });
  const existing = { ...parsed.messages[0], original_sha256: 'different' };
  const conflicts = compareImmutable(existing, parsed.messages[0], ['source_message_id', 'original_sha256'], parsed.messages[0].message_key);
  assert.deepEqual(conflicts.map((item) => item.field), ['original_sha256']);
});

test('wrong thread id and hidden-only exports fail closed', () => {
  assert.throws(() => parseCodexVisibleExport(fixture(), { expectedThreadId: '01a00000-0000-0000-0000-000000000002', batchKey: 'test-batch-1' }), /thread_id_mismatch/);
  const hidden = fixture();
  hidden.messages = hidden.messages.filter((message) => message.role === 'tool');
  assert.throws(() => parseCodexVisibleExport(hidden, { expectedThreadId: threadId, batchKey: 'test-batch-1' }), /no_visible_messages/);
});
