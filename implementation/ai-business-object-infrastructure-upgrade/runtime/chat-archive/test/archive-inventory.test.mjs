import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { analyzeArchiveFile, isPlatformInjectedLegacyUserText, isVisibleAssistantMessage, isVisibleUserMessage } from '../src/archive-inventory.mjs';

const threadId = '01a00000-0000-0000-0000-000000000001';

function record(type, payload) {
  return JSON.stringify({ timestamp: '2026-08-30T00:00:00.000Z', type, payload });
}

test('legacy platform envelopes are excluded while delegation remains user-visible', () => {
  assert.equal(isPlatformInjectedLegacyUserText('<environment_context>injected</environment_context>'), true);
  assert.equal(isPlatformInjectedLegacyUserText('# AGENTS.md instructions\ninjected'), true);
  assert.equal(isPlatformInjectedLegacyUserText('<codex_delegation><input>visible</input></codex_delegation>'), false);
  assert.equal(isVisibleUserMessage({ role: 'user', content: [{ type: 'input_text', text: '<codex_delegation>visible</codex_delegation>' }] }), true);
  assert.equal(isVisibleUserMessage({ role: 'user', content: [{ type: 'input_text', text: '<recommended_plugins>injected</recommended_plugins>' }] }), false);
  assert.equal(isVisibleUserMessage({ role: 'user', content: [{ type: 'input_text', text: '' }] }), false);
  assert.equal(isVisibleAssistantMessage({ role: 'assistant', content: [{ type: 'output_text', text: '' }] }), false);
  assert.equal(isVisibleAssistantMessage({ role: 'assistant', content: [{ type: 'output_text', text: 'visible' }] }), true);
});

test('archive analysis counts only visible user and assistant messages and never returns their bodies', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archive-inventory-'));
  const file = join(dir, `rollout-test-${threadId}.jsonl`);
  const lines = [
    record('session_meta', { id: threadId, timestamp: '2026-08-30T00:00:00.000Z' }),
    record('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>HIDDEN_MARKER</environment_context>' }] }),
    record('response_item', { type: 'message', role: 'user', internal_chat_message_metadata_passthrough: { content_item_kinds: ['environments.environment_context'] }, content: [{ type: 'input_text', text: 'HIDDEN_METADATA_MARKER' }] }),
    record('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<codex_delegation>VISIBLE_USER_MARKER</codex_delegation>' }] }),
    record('response_item', { type: 'message', role: 'user', internal_chat_message_metadata_passthrough: { content_item_kinds: ['user.text', 'user.image'] }, content: [{ type: 'input_text', text: 'VISIBLE_IMAGE_MARKER' }, { type: 'input_image', image_url: 'data:image/png;base64,aGVsbG8=', detail: 'auto' }] }),
    record('response_item', { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'VISIBLE_ASSISTANT_MARKER' }] }),
    record('response_item', { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: '' }] }),
    record('response_item', { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'HIDDEN_DEVELOPER_MARKER' }] }),
    record('response_item', { type: 'custom_tool_call_output', output: 'HIDDEN_TOOL_MARKER' }),
  ];
  writeFileSync(file, `${lines.join('\n')}\n`);
  const result = await analyzeArchiveFile({ archiveFilePath: file, threadId });
  assert.equal(result.sessionMetaMatchCount, 1);
  assert.equal(result.userVisibleMessages, 2);
  assert.equal(result.aiVisibleMessages, 1);
  assert.equal(result.attachmentCount, 1);
  assert.equal(result.invalidAttachmentCount, 0);
  assert.equal(result.visibleTextBytes, Buffer.byteLength('<codex_delegation>VISIBLE_USER_MARKER</codex_delegation>VISIBLE_IMAGE_MARKERVISIBLE_ASSISTANT_MARKER'));
  const serialized = JSON.stringify(result);
  for (const marker of ['VISIBLE_USER_MARKER', 'VISIBLE_ASSISTANT_MARKER', 'HIDDEN_MARKER', 'HIDDEN_METADATA_MARKER', 'HIDDEN_DEVELOPER_MARKER', 'HIDDEN_TOOL_MARKER']) {
    assert.equal(serialized.includes(marker), false);
  }
});

test('unfixed remote attachments are quarantined', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'archive-inventory-'));
  const file = join(dir, `rollout-test-${threadId}.jsonl`);
  writeFileSync(file, `${[
    record('session_meta', { id: threadId, timestamp: '2026-08-30T00:00:00.000Z' }),
    record('response_item', { type: 'message', role: 'user', content: [{ type: 'input_image', image_url: 'https://example.invalid/a.png' }] }),
  ].join('\n')}\n`);
  const result = await analyzeArchiveFile({ archiveFilePath: file, threadId });
  assert.equal(result.userVisibleMessages, 1);
  assert.equal(result.invalidAttachmentCount, 1);
  assert.deepEqual(result.attachmentErrors, ['远程附件未固化']);
});
