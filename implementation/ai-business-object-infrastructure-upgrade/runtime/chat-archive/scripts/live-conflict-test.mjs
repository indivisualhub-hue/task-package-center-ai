import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseCodexVisibleExport } from '../src/importer.mjs';
import { adminToken, listAll } from '../src/nocobase.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = resolve(root, 'test/fixtures/synthetic-codex-export-v1.json');
const source = JSON.parse(readFileSync(sourcePath, 'utf8'));
for (const message of source.messages) {
  for (const block of Array.isArray(message.content) ? message.content : []) {
    if (block?.path) block.path = resolve(dirname(sourcePath), block.path);
  }
}
const threadId = source.thread.id;
const batch = 'MTE15-U2-TEST-BATCH-C-CONFLICT-20260830';
const original = parseCodexVisibleExport(source, { expectedThreadId: threadId, batchKey: batch, dataType: '测试记录' });
const directory = mkdtempSync(join(tmpdir(), 'mte15-conflict-'));
const conflictPath = join(directory, 'conflict.json');
source.messages.find((message) => message.id === 'test-message-001').content[0].text = '同一消息身份，但内容已经被故意改动。';
writeFileSync(conflictPath, `${JSON.stringify(source, null, 2)}\n`, { mode: 0o600 });

try {
  const run = spawnSync(process.execPath, [
    resolve(root, 'scripts/import-codex-chat.mjs'),
    '--execute',
    '--source', conflictPath,
    '--thread-id', threadId,
    '--batch', batch,
    '--plane-ref', 'MTE-15/e76275d0-9339-4593-aba7-13cbb31fe297',
    '--evidence-ref', 'runtime/chat-archive/evidence/live-conflict-test.json',
    '--data-type', '测试记录',
  ], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  if (run.status !== 2) throw new Error(`conflict_import_exit_unexpected:${run.status}:${run.stderr}`);
  const output = JSON.parse(run.stdout);
  if (output.result !== 'CONFLICT' || output.old_content_unchanged !== true || output.ledger_created !== true || output.conflicts.length === 0) {
    throw new Error('conflict_import_contract_failed');
  }
  const token = await adminToken();
  const [messages, ledgers] = await Promise.all([
    listAll(token, 'zt_chat_v01_messages', ['id', 'message_key', 'original_sha256', 'visible_original_text']),
    listAll(token, 'zt_chat_v01_ingest_ledger', ['id', 'ingest_key', 'status', 'failed_count']),
  ]);
  const first = messages.find((message) => message.message_key === original.messages[0].message_key);
  const ledger = ledgers.find((item) => item.ingest_key === batch);
  if (!first || first.original_sha256 !== original.messages[0].original_sha256 || first.visible_original_text !== original.messages[0].visible_original_text) {
    throw new Error('old_message_changed_after_conflict');
  }
  if (!ledger || ledger.status !== 'conflict' || ledger.failed_count < 1) throw new Error('conflict_ledger_missing');
  console.log(JSON.stringify({
    result: 'PASS',
    conflict_count: output.conflicts.length,
    old_content_unchanged: true,
    conflict_ledger: { id: ledger.id, ingest_key: ledger.ingest_key, status: ledger.status },
    production: 0,
    secrets_recorded: false,
  }, null, 2));
} finally {
  rmSync(directory, { recursive: true, force: true });
}
