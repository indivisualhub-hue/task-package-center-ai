import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';

export const INVENTORY_PARSER_VERSION = 'codex-native-archive-inventory-v1.0.0';

const PLATFORM_USER_PREFIXES = [
  '<recommended_plugins>',
  '# AGENTS.md instructions',
  '<environment_context>',
  '<permissions instructions>',
  '<skills_instructions>',
  '<apps_instructions>',
  '<plugins_instructions>',
  '<multi_agent_mode>',
];

function textBlocks(payload) {
  return (Array.isArray(payload?.content) ? payload.content : [])
    .filter((block) => block?.type === 'input_text' || block?.type === 'output_text')
    .map((block) => (typeof block.text === 'string' ? block.text : ''));
}

export function isPlatformInjectedLegacyUserText(text) {
  const value = String(text ?? '').trimStart();
  return PLATFORM_USER_PREFIXES.some((prefix) => value.startsWith(prefix))
    || /^You have \d+ weighted tokens left\b/.test(value);
}

export function isVisibleUserMessage(payload) {
  if (payload?.role !== 'user') return false;
  const kinds = payload?.internal_chat_message_metadata_passthrough?.content_item_kinds;
  const hasContent = (Array.isArray(payload.content) ? payload.content : []).some((block) => (
    (block?.type === 'input_text' && typeof block.text === 'string' && block.text.length > 0)
    || (block?.type === 'input_image' && typeof block.image_url === 'string' && block.image_url.length > 0)
  ));
  if (!hasContent) return false;
  if (Array.isArray(kinds) && kinds.length > 0) return kinds.some((kind) => String(kind).startsWith('user.'));
  const text = textBlocks(payload).join('\n');
  return !isPlatformInjectedLegacyUserText(text);
}

export function isVisibleAssistantMessage(payload) {
  if (payload?.role !== 'assistant') return false;
  if (!Array.isArray(payload.content)) return false;
  return payload.content.some((block) => block?.type === 'output_text' && typeof block.text === 'string' && block.text.length > 0);
}

function inspectImageUrl(value) {
  if (typeof value !== 'string' || !value) return { available: false, reason: '附件地址缺失', bytes: null };
  if (value.startsWith('data:')) {
    const comma = value.indexOf(',');
    if (comma < 0) return { available: false, reason: '内嵌附件格式无效', bytes: null };
    const meta = value.slice(5, comma);
    const data = value.slice(comma + 1);
    try {
      const bytes = meta.includes(';base64')
        ? Buffer.from(data.replace(/\s+/g, ''), 'base64')
        : Buffer.from(decodeURIComponent(data), 'utf8');
      if (bytes.length === 0) return { available: false, reason: '内嵌附件为空', bytes: 0 };
      return { available: true, reason: null, bytes: bytes.length };
    } catch {
      return { available: false, reason: '内嵌附件无法解码', bytes: null };
    }
  }
  if (value.startsWith('file://')) {
    try {
      const stat = statSync(fileURLToPath(value));
      return stat.isFile()
        ? { available: true, reason: null, bytes: stat.size }
        : { available: false, reason: '本机附件不是文件', bytes: null };
    } catch {
      return { available: false, reason: '本机附件不可读取', bytes: null };
    }
  }
  return { available: false, reason: '远程附件未固化', bytes: null };
}

export async function analyzeArchiveFile({ archiveFilePath, threadId }) {
  const stat = statSync(archiveFilePath);
  const hash = createHash('sha256');
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let lineNumber = 0;
  const result = {
    sourceFileBytes: stat.size,
    sourceFileSha256: null,
    sessionMetaCount: 0,
    sessionMetaMatchCount: 0,
    matchedStartTimes: [],
    userVisibleMessages: 0,
    aiVisibleMessages: 0,
    visibleTextBytes: 0,
    attachmentCount: 0,
    attachmentBytes: 0,
    invalidAttachmentCount: 0,
    attachmentErrors: [],
    assistantMissingPhaseCount: 0,
    hiddenSkippedRecordCount: 0,
    parseErrors: [],
    unknownVisibleContentTypes: [],
  };
  const unknownTypes = new Set();
  const startTimes = new Set();

  const processLine = (line) => {
    lineNumber += 1;
    if (!line) return;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      result.parseErrors.push(lineNumber);
      return;
    }
    if (record?.type === 'session_meta') {
      result.sessionMetaCount += 1;
      const payload = record.payload ?? {};
      if (payload.id === threadId || payload.session_id === threadId) {
        result.sessionMetaMatchCount += 1;
        if (typeof payload.timestamp === 'string' && !Number.isNaN(new Date(payload.timestamp).valueOf())) {
          startTimes.add(new Date(payload.timestamp).toISOString());
        }
      }
      return;
    }
    if (record?.type !== 'response_item' || record?.payload?.type !== 'message') {
      result.hiddenSkippedRecordCount += 1;
      return;
    }
    const payload = record.payload;
    const visibleUser = isVisibleUserMessage(payload);
    const visibleAssistant = isVisibleAssistantMessage(payload);
    if (!visibleUser && !visibleAssistant) {
      result.hiddenSkippedRecordCount += 1;
      return;
    }
    if (visibleUser) result.userVisibleMessages += 1;
    if (visibleAssistant) {
      result.aiVisibleMessages += 1;
      if (!payload.phase) result.assistantMissingPhaseCount += 1;
    }
    for (const block of payload.content ?? []) {
      if (block?.type === 'input_text' || block?.type === 'output_text') {
        if (typeof block.text !== 'string') unknownTypes.add(`${block?.type}:missing_text`);
        else result.visibleTextBytes += Buffer.byteLength(block.text, 'utf8');
        continue;
      }
      if (block?.type === 'input_image') {
        result.attachmentCount += 1;
        const inspected = inspectImageUrl(block.image_url);
        if (inspected.available) result.attachmentBytes += inspected.bytes ?? 0;
        else {
          result.invalidAttachmentCount += 1;
          result.attachmentErrors.push(inspected.reason);
        }
        continue;
      }
      unknownTypes.add(String(block?.type ?? 'missing_type'));
    }
  };

  for await (const chunk of createReadStream(archiveFilePath)) {
    hash.update(chunk);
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

  result.sourceFileSha256 = hash.digest('hex');
  result.matchedStartTimes = [...startTimes].sort();
  result.attachmentErrors = [...new Set(result.attachmentErrors)].sort();
  result.unknownVisibleContentTypes = [...unknownTypes].sort();
  return result;
}
