import { createHash } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { analyzeArchiveFile, INVENTORY_PARSER_VERSION } from '../src/archive-inventory.mjs';

function argument(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

function isoFromNative(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return new Date(value * 1000).toISOString();
}

const snapshotPath = resolve(argument('--snapshot') ?? '');
const archiveDir = resolve(argument('--archive-dir') ?? '');
const outputPath = resolve(argument('--output') ?? '');
if (!snapshotPath || !archiveDir || !outputPath) throw new Error('usage: --snapshot <json> --archive-dir <dir> --output <json>');

const snapshotBytes = readFileSync(snapshotPath);
const snapshot = JSON.parse(snapshotBytes);
if (snapshot.schemaVersion !== 'codex-native-archived-snapshot-v1') throw new Error('snapshot_schema_mismatch');
if (snapshot.rowCount !== snapshot.rows?.length) throw new Error('snapshot_count_mismatch');
const snapshotIds = snapshot.rows.map((row) => row.id);
if (new Set(snapshotIds).size !== snapshotIds.length) throw new Error('snapshot_duplicate_ids');
if (snapshot.rows.some((row) => row.kind !== 'codex')) throw new Error('snapshot_non_codex_row');

const projectLabels = new Map((snapshot.projects ?? []).map((project) => [project.projectId, project.label]));
const fileIndex = new Map();
for (const name of readdirSync(archiveDir)) {
  const match = name.match(/-([0-9a-f-]{36})\.jsonl$/i);
  if (!match) continue;
  const files = fileIndex.get(match[1]) ?? [];
  files.push(resolve(archiveDir, name));
  fileIndex.set(match[1], files);
}

const rows = [];
for (let index = 0; index < snapshot.rows.length; index += 1) {
  const native = snapshot.rows[index];
  const candidates = fileIndex.get(native.id) ?? [];
  const reasons = [];
  let analysis = null;
  if (candidates.length === 0) reasons.push('本机对应档案缺失');
  else if (candidates.length > 1) reasons.push('同一任务编号对应多个本机档案');
  else {
    analysis = await analyzeArchiveFile({ archiveFilePath: candidates[0], threadId: native.id });
    if (analysis.sessionMetaMatchCount === 0) reasons.push('档案内部任务身份不匹配');
    if (analysis.matchedStartTimes.length > 1) reasons.push('档案内部开始时间不一致');
    if (analysis.parseErrors.length > 0) reasons.push(`档案存在 ${analysis.parseErrors.length} 行解析失败`);
    if (analysis.invalidAttachmentCount > 0) reasons.push(`${analysis.invalidAttachmentCount} 个附件不可取`);
    if (analysis.unknownVisibleContentTypes.length > 0) reasons.push(`发现未知可见内容类型：${analysis.unknownVisibleContentTypes.join(', ')}`);
    if (analysis.userVisibleMessages + analysis.aiVisibleMessages === 0) reasons.push('没有可见用户或 AI 消息');
  }
  rows.push({
    selectionResult: '待决定',
    batchName: '',
    windowType: 'Codex',
    accountProjectRange: native.projectId ? (projectLabels.get(native.projectId) ?? '本机 Codex（项目名称不可用）') : '本机 Codex（无项目）',
    title: native.title ?? '',
    startedAt: analysis?.matchedStartTimes?.[0] ?? null,
    lastUpdatedAt: isoFromNative(native.updatedAt),
    archiveVerifiedAt: snapshot.capturedAt,
    userVisibleMessages: analysis?.userVisibleMessages ?? null,
    aiVisibleMessages: analysis?.aiVisibleMessages ?? null,
    totalVisibleMessages: analysis ? analysis.userVisibleMessages + analysis.aiVisibleMessages : null,
    attachmentCount: analysis?.attachmentCount ?? null,
    visibleTextBytes: analysis?.visibleTextBytes ?? null,
    threadId: native.id,
    archiveStatus: '已归档',
    importability: reasons.length === 0 ? '可选' : '不可选',
    anomalyReason: reasons.join('；'),
    notes: '',
    sourceFileBasename: candidates.length === 1 ? basename(candidates[0]) : null,
    sourceFileBytes: analysis?.sourceFileBytes ?? null,
    sourceFileSha256: analysis?.sourceFileSha256 ?? null,
    assistantMissingPhaseCount: analysis?.assistantMissingPhaseCount ?? null,
    hiddenSkippedRecordCount: analysis?.hiddenSkippedRecordCount ?? null,
    attachmentBytes: analysis?.attachmentBytes ?? null,
  });
  if ((index + 1) % 50 === 0 || index + 1 === snapshot.rows.length) process.stderr.write(`processed ${index + 1}/${snapshot.rows.length}\n`);
}

const selectable = rows.filter((row) => row.importability === '可选').length;
const summary = {
  archivedTaskCount: rows.length,
  selectableCount: selectable,
  anomalyCount: rows.length - selectable,
  startedAtMin: rows.map((row) => row.startedAt).filter(Boolean).sort()[0] ?? null,
  lastUpdatedAtMax: rows.map((row) => row.lastUpdatedAt).filter(Boolean).sort().at(-1) ?? null,
  userVisibleMessages: rows.reduce((sum, row) => sum + (row.userVisibleMessages ?? 0), 0),
  aiVisibleMessages: rows.reduce((sum, row) => sum + (row.aiVisibleMessages ?? 0), 0),
  totalVisibleMessages: rows.reduce((sum, row) => sum + (row.totalVisibleMessages ?? 0), 0),
  attachmentCount: rows.reduce((sum, row) => sum + (row.attachmentCount ?? 0), 0),
  visibleTextBytes: rows.reduce((sum, row) => sum + (row.visibleTextBytes ?? 0), 0),
};
const unsigned = {
  schemaVersion: 'codex-archived-inventory-manifest-v1',
  parserVersion: INVENTORY_PARSER_VERSION,
  generatedAt: new Date().toISOString(),
  nativeSnapshotCapturedAt: snapshot.capturedAt,
  nativeSnapshotSha256: sha256(snapshotBytes),
  archiveIdSetSha256: sha256([...snapshotIds].sort().join('\n')),
  candidateRule: 'Only task ids returned by the Codex native archived task list are eligible.',
  chatBodyStored: false,
  hiddenContentStored: false,
  chatgptWorkStatus: '待补：当前来源不可用，本清单不得解释为 0',
  summary,
  rows,
};
const manifest = { ...unsigned, manifestSha256: sha256(JSON.stringify(canonical(unsigned))) };
writeFileSync(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({ outputPath, manifestSha256: manifest.manifestSha256, summary }, null, 2));
