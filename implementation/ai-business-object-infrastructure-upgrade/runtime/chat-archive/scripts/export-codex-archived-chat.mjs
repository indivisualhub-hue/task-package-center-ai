import { resolve } from 'node:path';

import { exportArchivedConversation } from '../src/archive-export.mjs';

function argument(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function required(name) {
  const value = argument(name);
  if (typeof value !== 'string' || !value.trim()) throw new Error(`missing_${name.replace(/^--/, '')}`);
  return value;
}

function expectedInteger(name) {
  const value = Number(required(name));
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`invalid_${name.replace(/^--/, '')}`);
  return value;
}

const result = await exportArchivedConversation({
  archiveFilePath: resolve(required('--source')),
  outputPath: resolve(required('--output')),
  attachmentDir: resolve(required('--attachment-dir')),
  threadId: required('--thread-id'),
  title: required('--title'),
  accountRangeAlias: argument('--account-range', '本机 Codex（无项目）'),
  expectedSourceSha256: required('--expected-source-sha256'),
  expectedUserMessages: expectedInteger('--expected-user-messages'),
  expectedAiMessages: expectedInteger('--expected-ai-messages'),
  expectedAttachments: expectedInteger('--expected-attachments'),
  expectedVisibleTextBytes: expectedInteger('--expected-visible-text-bytes'),
});

console.log(JSON.stringify({ result: 'PASS', ...result }, null, 2));
