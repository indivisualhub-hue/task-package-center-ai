import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { exportArchivedConversation } from '../src/archive-export.mjs';
import { sha256 } from '../src/importer.mjs';

const threadId = '01a00000-0000-0000-0000-000000000001';

function record(type, payload, timestamp = '2026-08-30T00:00:00.000Z') {
  return JSON.stringify({ timestamp, type, payload });
}

test('archived export preserves only visible content and materializes stable attachments', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archive-export-'));
  const source = join(dir, `rollout-test-${threadId}.jsonl`);
  const output = join(dir, 'visible.json');
  const attachments = join(dir, 'attachments');
  const lines = [
    record('session_meta', { id: threadId, timestamp: '2026-08-30T00:00:00.000Z' }),
    record('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>HIDDEN_PLATFORM</environment_context>' }] }),
    record('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'VISIBLE_USER' }, { type: 'input_image', image_url: 'data:image/png;base64,aGVsbG8=' }] }, '2026-08-30T00:00:01.000Z'),
    record('response_item', { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'VISIBLE_AI' }] }, '2026-08-30T00:00:02.000Z'),
    record('response_item', { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'HIDDEN_DEVELOPER' }] }),
    record('response_item', { type: 'custom_tool_call_output', output: 'HIDDEN_TOOL' }),
  ];
  const sourceBytes = Buffer.from(`${lines.join('\n')}\n`);
  writeFileSync(source, sourceBytes);
  const result = await exportArchivedConversation({
    archiveFilePath: source,
    outputPath: output,
    attachmentDir: attachments,
    threadId,
    title: 'Fixture',
    expectedSourceSha256: sha256(sourceBytes),
    expectedUserMessages: 1,
    expectedAiMessages: 1,
    expectedAttachments: 1,
    expectedVisibleTextBytes: Buffer.byteLength('VISIBLE_USERVISIBLE_AI'),
  });
  const exported = JSON.parse(readFileSync(output, 'utf8'));
  assert.equal(result.extraction.total_visible_messages, 2);
  assert.equal(exported.messages[0].id, 'native-line-000000003');
  assert.equal(exported.messages[0].content[1].id, 'native-line-000000003-image-002');
  assert.equal(readFileSync(exported.messages[0].content[1].path, 'utf8'), 'hello');
  const serialized = JSON.stringify(exported);
  assert.equal(serialized.includes('VISIBLE_USER'), true);
  assert.equal(serialized.includes('VISIBLE_AI'), true);
  for (const marker of ['HIDDEN_PLATFORM', 'HIDDEN_DEVELOPER', 'HIDDEN_TOOL']) assert.equal(serialized.includes(marker), false);
});

test('archived export fails closed when deterministic expectations drift', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archive-export-'));
  const source = join(dir, `rollout-test-${threadId}.jsonl`);
  const bytes = Buffer.from(`${record('session_meta', { id: threadId })}\n${record('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'VISIBLE' }] })}\n`);
  writeFileSync(source, bytes);
  await assert.rejects(() => exportArchivedConversation({
    archiveFilePath: source,
    outputPath: join(dir, 'visible.json'),
    attachmentDir: join(dir, 'attachments'),
    threadId,
    title: 'Fixture',
    expectedSourceSha256: sha256(bytes),
    expectedUserMessages: 2,
    expectedAiMessages: 0,
    expectedAttachments: 0,
    expectedVisibleTextBytes: Buffer.byteLength('VISIBLE'),
  }), /archive_export_check_failed/);
});
