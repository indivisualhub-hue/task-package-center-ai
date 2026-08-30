import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';

import { isVisibleAssistantMessage, isVisibleUserMessage } from './archive-inventory.mjs';

export const ARCHIVE_EXPORT_VERSION = 'codex-native-visible-export-v1.0.0';

const MIME_EXTENSIONS = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/gif', '.gif'],
  ['image/webp', '.webp'],
  ['image/heic', '.heic'],
]);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function decodeDataUrl(value) {
  const comma = value.indexOf(',');
  if (comma < 0) throw new Error('invalid_data_url');
  const meta = value.slice(5, comma);
  const encoded = value.slice(comma + 1);
  const mime = meta.split(';')[0] || 'application/octet-stream';
  const bytes = meta.includes(';base64')
    ? Buffer.from(encoded.replace(/\s+/g, ''), 'base64')
    : Buffer.from(decodeURIComponent(encoded), 'utf8');
  if (bytes.length === 0) throw new Error('empty_data_url');
  return { mime, bytes };
}

function attachmentFromImage({ imageUrl, attachmentDir, lineNumber, blockNumber }) {
  const sourceId = `native-line-${String(lineNumber).padStart(9, '0')}-image-${String(blockNumber).padStart(3, '0')}`;
  if (typeof imageUrl !== 'string' || !imageUrl) throw new Error(`attachment_url_missing:${sourceId}`);
  let mime = 'application/octet-stream';
  let extension = '.bin';
  let bytes;
  if (imageUrl.startsWith('data:')) {
    const decoded = decodeDataUrl(imageUrl);
    mime = decoded.mime;
    extension = MIME_EXTENSIONS.get(mime) ?? '.bin';
    bytes = decoded.bytes;
  } else if (imageUrl.startsWith('file://')) {
    const sourcePath = fileURLToPath(imageUrl);
    const stat = statSync(sourcePath);
    if (!stat.isFile()) throw new Error(`attachment_not_file:${sourceId}`);
    extension = extname(sourcePath) || '.bin';
    const filename = `${sourceId}${extension.toLowerCase()}`;
    const outputPath = resolve(attachmentDir, filename);
    copyFileSync(sourcePath, outputPath);
    return { id: sourceId, path: outputPath, filename, mime, bytes: stat.size };
  } else {
    throw new Error(`remote_attachment_not_frozen:${sourceId}`);
  }
  if (bytes.length > 10 * 1024 * 1024) throw new Error(`attachment_too_large:${sourceId}`);
  const filename = `${sourceId}${extension}`;
  const outputPath = resolve(attachmentDir, filename);
  writeFileSync(outputPath, bytes, { mode: 0o600 });
  return { id: sourceId, path: outputPath, filename, mime, bytes: bytes.length };
}

export async function exportArchivedConversation({
  archiveFilePath,
  outputPath,
  attachmentDir,
  threadId,
  title,
  accountRangeAlias = '本机 Codex（无项目）',
  expectedSourceSha256,
  expectedUserMessages,
  expectedAiMessages,
  expectedAttachments,
  expectedVisibleTextBytes,
}) {
  mkdirSync(attachmentDir, { recursive: true });
  const sourceHash = createHash('sha256');
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let lineNumber = 0;
  let sessionMatches = 0;
  let userMessages = 0;
  let aiMessages = 0;
  let visibleTextBytes = 0;
  let attachmentCount = 0;
  let hiddenSkippedRecords = 0;
  let sequence = 0;
  const messages = [];

  const processLine = (line) => {
    lineNumber += 1;
    if (!line) return;
    const record = JSON.parse(line);
    if (record?.type === 'session_meta') {
      const payload = record.payload ?? {};
      if (payload.id === threadId || payload.session_id === threadId) sessionMatches += 1;
      return;
    }
    if (record?.type !== 'response_item' || record?.payload?.type !== 'message') {
      hiddenSkippedRecords += 1;
      return;
    }
    const payload = record.payload;
    const visibleUser = isVisibleUserMessage(payload);
    const visibleAssistant = isVisibleAssistantMessage(payload);
    if (!visibleUser && !visibleAssistant) {
      hiddenSkippedRecords += 1;
      return;
    }
    sequence += 1;
    if (visibleUser) userMessages += 1;
    if (visibleAssistant) aiMessages += 1;
    const content = [];
    for (let blockIndex = 0; blockIndex < payload.content.length; blockIndex += 1) {
      const block = payload.content[blockIndex];
      if (block?.type === 'input_text' || block?.type === 'output_text') {
        if (typeof block.text !== 'string') throw new Error(`visible_text_missing:${lineNumber}:${blockIndex + 1}`);
        visibleTextBytes += Buffer.byteLength(block.text, 'utf8');
        content.push({ type: block.type, text: block.text });
        continue;
      }
      if (block?.type === 'input_image') {
        const attachment = attachmentFromImage({
          imageUrl: block.image_url,
          attachmentDir,
          lineNumber,
          blockNumber: blockIndex + 1,
        });
        attachmentCount += 1;
        content.push({
          type: 'attachment',
          id: attachment.id,
          path: attachment.path,
          filename: attachment.filename,
          mime: attachment.mime,
          bytes: attachment.bytes,
        });
        continue;
      }
      throw new Error(`unknown_visible_content_type:${lineNumber}:${blockIndex + 1}:${String(block?.type ?? 'missing')}`);
    }
    messages.push({
      id: `native-line-${String(lineNumber).padStart(9, '0')}`,
      role: payload.role,
      phase: typeof payload.phase === 'string' ? payload.phase : null,
      sequence,
      created_at: new Date(record.timestamp).toISOString(),
      content,
    });
  };

  for await (const chunk of createReadStream(archiveFilePath)) {
    sourceHash.update(chunk);
    pending += decoder.write(chunk);
    let newline = pending.indexOf('\n');
    while (newline >= 0) {
      processLine(pending.slice(0, newline).replace(/\r$/, ''));
      pending = pending.slice(newline + 1);
      newline = pending.indexOf('\n');
    }
  }
  pending += decoder.end();
  if (pending) processLine(pending.replace(/\r$/, ''));

  const sourceFileSha256 = sourceHash.digest('hex');
  const checks = {
    sourceSha256: sourceFileSha256 === expectedSourceSha256,
    sessionIdentity: sessionMatches > 0,
    userMessages: userMessages === expectedUserMessages,
    aiMessages: aiMessages === expectedAiMessages,
    attachments: attachmentCount === expectedAttachments,
    visibleTextBytes: visibleTextBytes === expectedVisibleTextBytes,
  };
  if (Object.values(checks).some((passed) => !passed)) {
    throw new Error(`archive_export_check_failed:${JSON.stringify({ checks, sourceFileSha256, userMessages, aiMessages, attachmentCount, visibleTextBytes })}`);
  }

  const extraction = {
    version: ARCHIVE_EXPORT_VERSION,
    source_file_basename: basename(archiveFilePath),
    source_file_bytes: statSync(archiveFilePath).size,
    source_file_sha256: sourceFileSha256,
    source_message_id_strategy: 'stable native JSONL line number because legacy source messages have no native message id',
    user_visible_messages: userMessages,
    ai_visible_messages: aiMessages,
    total_visible_messages: messages.length,
    visible_attachments: attachmentCount,
    visible_text_bytes: visibleTextBytes,
    hidden_skipped_records: hiddenSkippedRecords,
    checks,
  };
  const exported = {
    schema_version: 'codex-visible-export-v1',
    thread: {
      id: threadId,
      source_system: 'Codex Desktop',
      account_range_alias: accountRangeAlias,
      title,
      archive_confirmed: true,
    },
    messages,
    extraction,
  };
  const exportBytes = Buffer.from(`${JSON.stringify(exported, null, 2)}\n`, 'utf8');
  writeFileSync(outputPath, exportBytes, { mode: 0o600 });
  return {
    outputPath,
    outputBytes: exportBytes.length,
    outputSha256: sha256(exportBytes),
    canonicalMessageShapeSha256: sha256(JSON.stringify(canonical(messages))),
    extraction,
  };
}
