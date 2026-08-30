import { loadRuntimeRegistry, publicManifest } from './runtime-registry.mjs';
import { dataApiPaths } from './data-openapi.mjs';
import { uiApiPaths } from './ui-openapi.mjs';
import { SERVICE_VERSION } from './version.mjs';
import { ORDINARY_TEXT_CONTRACT, normalizeOrdinaryText, ordinaryTextContractFor } from './text-policy.mjs';

const DEFAULT_BASE_URL = 'https://nocobase-app-production.up.railway.app';
const ROLE = 'chatgpt_action_task_rw_v01';
const MAX_BODY = 1024 * 1024;
const MAX_UPSTREAM_RESPONSE_BYTES = 500_000;
const MAX_UI_COLLECTION_META_BYTES = 750_000;
const AUDIT_TYPE = 'audit_logs';

const fail = (code, status = 400, retryable = undefined) => { throw Object.assign(new Error(code), { status, ...(retryable === undefined ? {} : { retryable }) }); };
const payloadData = (value) => value?.data?.data ?? value?.data ?? value;
const payloadRows = (value) => Array.isArray(value?.data) ? value.data : Array.isArray(value?.data?.rows) ? value.data.rows : Array.isArray(value?.rows) ? value.rows : [];

export function resolveUpstreamBaseUrl(env = {}) {
  let url;
  try { url = new URL(String(env.NOCOBASE_BASE_URL || DEFAULT_BASE_URL)); } catch { fail('invalid_nocobase_base_url', 500); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) fail('invalid_nocobase_base_url', 500);
  return url;
}

export function resolveRegistryEnvironment(env = {}) {
  const value = String(env.REGISTRY_ENVIRONMENT || 'production');
  if (!['production', 'isolated_staging'].includes(value)) fail('invalid_registry_environment', 500);
  return value;
}

async function upstream(path, env, { method = 'GET', body, maxResponseBytes = MAX_UPSTREAM_RESPONSE_BYTES } = {}) {
  let response;
  try {
    response = await fetch(new URL(path, resolveUpstreamBaseUrl(env)), {
      method,
      headers: { Accept: 'application/json', Authorization: `Bearer ${env.NOCOBASE_API_KEY}`, 'X-Role': ROLE, 'X-Timezone': '+08:00', 'X-Locale': 'zh-CN', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
  } catch { fail('upstream_unavailable', 502); }
  const text = await response.text();
  if (text.length > maxResponseBytes) fail('upstream_response_too_large', 502);
  let payload;
  try { payload = text ? JSON.parse(text) : {}; } catch { fail('upstream_invalid_response', 502); }
  if (!response.ok) {
    if (response.status === 404) fail('record_not_found', 404);
    if ([401, 403].includes(response.status)) fail('upstream_access_denied', 502);
    if (response.status === 409) fail('upstream_conflict', 409);
    if (response.status === 422) fail('upstream_validation_failed', 422);
    fail('upstream_request_failed', 502);
  }
  return payload;
}

async function context(env) {
  const registry = await loadRuntimeRegistry((path) => upstream(path, env), resolveRegistryEnvironment(env));
  return { env, registry };
}

const item = (ctx, type) => ctx.registry.get(type);
const safeScalar = (value) => typeof value === 'string' ? value.slice(0, ORDINARY_TEXT_CONTRACT.maximum) : value === null || ['number', 'boolean'].includes(typeof value) ? value : null;

function projectRecord(ctx, type, value) {
  const config = item(ctx, type);
  const output = {};
  for (const field of config.output_fields) if (Object.hasOwn(value, field)) output[field] = safeScalar(value[field]);
  for (const [name, relation] of Object.entries(config.relations)) {
    if (output[relation.foreign_key] !== undefined) continue;
    const current = value[name];
    if (current && typeof current === 'object') output[relation.foreign_key] = safeScalar(current[relation.target_key ?? 'id'] ?? current.id);
    else if (current !== undefined) output[relation.foreign_key] = safeScalar(current);
  }
  return output;
}

async function exact(ctx, type, id) {
  if (!/^\d+$/.test(String(id))) fail('record_not_found', 404);
  const config = item(ctx, type);
  const fields = encodeURIComponent(config.logical_fields.join(','));
  const record = payloadData(await upstream(`/api/${config.collection}:get/${encodeURIComponent(id)}?fields=${fields}`, ctx.env));
  if (!record?.id) fail('record_not_found', 404);
  return projectRecord(ctx, type, record);
}

function filterField(config, field) {
  if (!config.filter_fields.includes(field) && !Object.values(config.relations).some((relation) => relation.foreign_key === field)) fail(`filter_field_not_allowed:${field}`, 403);
  return field;
}

function parseExactFilters(raw, config) {
  if (!raw) return null;
  let value;
  try { value = JSON.parse(raw); } catch { fail('invalid_filters_json'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('invalid_filters_json');
  const entries = Object.entries(value);
  if (entries.length > 12) fail('too_many_filters');
  return Object.fromEntries(entries.map(([field, fieldValue]) => {
    filterField(config, field);
    if (fieldValue === null || ['string', 'number', 'boolean'].includes(typeof fieldValue)) return [field, fieldValue];
    fail(`invalid_filter_value:${field}`);
  }));
}

async function list(ctx, type, { query = '', status = '', projectId = '', relationName = '', relationId = '', filtersJson = '', sort = '-updatedAt', page = 1, pageSize = 20, filterOverride } = {}) {
  const config = item(ctx, type);
  const filters = [];
  if (filterOverride) filters.push(filterOverride);
  const exactFilters = parseExactFilters(filtersJson, config);
  if (exactFilters) filters.push(exactFilters);
  if (query) {
    if (!config.text_fields.length) fail('query_not_supported_for_object_type');
    filters.push({ $or: config.text_fields.map((field) => ({ [field]: { $includes: String(query).slice(0, 200) } })) });
  }
  if (status) { filterField(config, 'status'); filters.push({ status: String(status) }); }
  if (projectId) {
    const relation = config.relations.project;
    if (!relation) fail('project_filter_not_supported_for_object_type');
    filters.push({ [relation.foreign_key]: positiveId(projectId, 'project_id') });
  }
  if (relationName || relationId) {
    const relation = config.relations[relationName];
    if (!relation || !relationId) fail('invalid_relation_filter');
    filters.push({ [relation.foreign_key]: positiveId(relationId, 'relation_id') });
  }
  const sortName = String(sort || '-updatedAt');
  const sortFields = sortName.split(',').map((name) => name.trim()).filter(Boolean);
  if (!sortFields.length || sortFields.length > 2) fail('invalid_sort');
  for (const name of sortFields) {
    const sortField = name.replace(/^-/, '');
    if (!config.sort_fields.includes(sortField)) fail(`sort_field_not_allowed:${sortField}`, 403);
  }
  const filter = filters.length > 1 ? { $and: filters } : filters[0] ?? {};
  const params = new URLSearchParams({ page: String(clamp(page, 1, 10_000, 1)), pageSize: String(clamp(pageSize, 1, 50, 20)), sort: sortName, fields: config.logical_fields.join(',') });
  if (Object.keys(filter).length) params.set('filter', JSON.stringify(filter));
  const payload = await upstream(`/api/${config.collection}:list?${params}`, ctx.env);
  const projected = payloadRows(payload).map((row) => projectRecord(ctx, type, row));
  return { registry_version: ctx.registry.version, object_type: type, page: Number(params.get('page')), page_size: Number(params.get('pageSize')), total: Number(payload?.meta?.count ?? payload?.data?.meta?.count ?? projected.length), items: projected };
}

function positiveId(value, field) { const number = Number(value); if (!Number.isSafeInteger(number) || number <= 0) fail(`invalid_${field}`); return number; }
function clamp(value, min, max, fallback) { if (value === null || value === undefined || value === '') return fallback; const number = Number(value); return Number.isInteger(number) ? Math.min(max, Math.max(min, number)) : fallback; }
function parseJsonString(value, field) { if (typeof value !== 'string' || !value || new TextEncoder().encode(value).byteLength > MAX_BODY) fail(`invalid_${field}`); let parsed; try { parsed = JSON.parse(value); } catch { fail(`invalid_${field}`); } if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail(`invalid_${field}`); return parsed; }
function operationKey(value) { if (!/^[A-Za-z0-9._:-]{8,120}$/.test(String(value ?? ''))) fail('invalid_operation_key'); return String(value); }

function normalize(ctx, type, values, create) {
  const config = item(ctx, type);
  if (config.accessProfile !== 'business_rw' || (create ? !config.createAllowed : !config.updateAllowed)) fail('object_type_not_writable', 403);
  const unknown = Object.keys(values).filter((field) => !config.writable_fields.includes(field));
  if (unknown.length) fail(`field_not_allowed:${unknown.sort().join(',')}`, 403);
  if (!Object.keys(values).length) fail('empty_values');
  const source = { ...values };
  if (create) {
    for (const field of config.fields) {
      if (!field.writable || source[field.name] !== undefined || field.default === undefined || field.default === null) continue;
      source[field.name] = field.default;
    }
    for (const field of config.required_create) if (source[field] === undefined || source[field] === null || source[field] === '') fail(`required_field_missing:${field}`);
  }
  const result = {};
  for (const [field, value] of Object.entries(source)) {
    if (value === null) { if (!config.nullable_fields.includes(field)) fail(`field_not_nullable:${field}`); result[field] = null; continue; }
    if (config.relations[field]) { result[field] = positiveId(value, `${field}_id`); continue; }
    if (config.enums[field]?.length) { const text = String(value); if (!config.enums[field].includes(text)) fail(`invalid_enum:${field}`); result[field] = text; continue; }
    if (config.integer_fields.includes(field)) { const number = Number(value); if (!Number.isInteger(number)) fail(`invalid_integer:${field}`); result[field] = number; continue; }
    if (config.date_fields.includes(field)) { const text = String(value); if (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(text) || Number.isNaN(Date.parse(text.length === 10 ? `${text}T00:00:00Z` : text))) fail(`invalid_date:${field}`); result[field] = text; continue; }
    const schema = config.fields.find((entry) => entry.name === field);
    if (schema?.type === 'boolean') { if (typeof value !== 'boolean') fail(`invalid_boolean:${field}`); result[field] = value; continue; }
    const normalized = normalizeOrdinaryText(value, ordinaryTextContractFor(config, schema) ?? undefined);
    if (normalized === null) fail(`invalid_text:${field}`);
    result[field] = normalized;
  }
  return result;
}

function ensureDeletable(ctx, type) {
  const config = item(ctx, type);
  if (!config.businessObject || config.accessProfile !== 'business_rw' || !config.deleteAllowed) fail('object_type_not_deletable', 403);
  return config;
}

function inboundRelations(ctx, targetType) {
  return ctx.registry.entries.flatMap((source) => Object.entries(source.relations ?? {})
    .filter(([, relation]) => relation?.target_type === targetType)
    .map(([name, relation]) => ({ source, name, relation })));
}

async function ensureNoInboundReferences(ctx, targetType, id) {
  for (const { source, relation } of inboundRelations(ctx, targetType)) {
    if (!relation.foreign_key) fail('delete_relation_preflight_failed', 409, false);
    const params = new URLSearchParams({
      page: '1', pageSize: '1', fields: 'id',
      filter: JSON.stringify({ [relation.foreign_key]: Number(id) }),
    });
    try {
      const references = payloadRows(await upstream(`/api/${source.collection}:list?${params}`, ctx.env));
      if (references.length) fail('delete_relation_constraint', 409, false);
    } catch (cause) {
      if (cause?.message === 'delete_relation_constraint') throw cause;
      fail('delete_relation_preflight_failed', 409, false);
    }
  }
}

async function relationContext(ctx, type, values) {
  const config = item(ctx, type);
  const targets = {};
  const projectIds = new Set();
  for (const [name, relation] of Object.entries(config.relations)) {
    if (values[name] === undefined || values[name] === null) continue;
    const target = await exact(ctx, relation.target_type, values[name]);
    targets[name] = target;
    if (name === 'project') projectIds.add(Number(target.id));
    else if (target.project_id) projectIds.add(Number(target.project_id));
  }
  projectIds.delete(0); projectIds.delete(NaN);
  if (projectIds.size > 1) fail('cross_project_relation_denied', 409);
  if (type === 'evidences' && !['task', 'decision', 'change_proposal'].some((name) => values[name])) fail('evidence_requires_parent_relation');
  if (type === 'work_package_tasks') {
    if (!targets.work_package || !targets.task || Number(targets.work_package.project_id) !== Number(targets.task.project_id)) fail('cross_project_relation_denied', 409);
    const duplicate = await list(ctx, type, { filterOverride: { work_package_id: targets.work_package.id, task_id: targets.task.id }, pageSize: 2 });
    if (duplicate.items.length) fail('relation_already_exists', 409);
  }
  return { targets, project_id: [...projectIds][0] ?? null };
}

function associationValues(ctx, type, record) { const values = {}; for (const [name, relation] of Object.entries(item(ctx, type).relations)) if (record[relation.foreign_key] !== undefined) values[name] = record[relation.foreign_key]; return values; }

async function enforceState(ctx, type, merged, existing) {
  if (type === 'tasks' && merged.status === 'done' && existing?.status !== 'done') {
    const evidence = await list(ctx, 'evidences', { relationName: 'task', relationId: existing.id, pageSize: 1 });
    if (!evidence.items.length) fail('task_done_requires_evidence', 409);
  }
  if (type === 'releases' && merged.status === 'released' && existing?.status !== 'released') {
    const features = await list(ctx, 'features', { projectId: merged.project, pageSize: 50 });
    if (!features.items.length) fail('release_requires_features_and_passed_tests', 409);
    for (const feature of features.items) {
      const tests = await list(ctx, 'tests', { relationName: 'feature', relationId: feature.id, pageSize: 50 });
      if (!tests.items.length || tests.items.some((test) => test.status !== 'passed')) fail('release_requires_all_tests_passed', 409);
    }
  }
  if (type === 'governance_rules') {
    const expected = { 1: 'ALLOW', 2: 'ASK', 3: 'REFUSE' }[merged.risk_level];
    if (expected && merged.permission_mode !== expected) fail('governance_risk_permission_mismatch', 409);
  }
}

async function auditByKey(ctx, key) {
  const auditConfig = item(ctx, AUDIT_TYPE);
  const filter = encodeURIComponent(JSON.stringify({ action_key: key }));
  const fields = encodeURIComponent(auditConfig.logical_fields.join(','));
  const value = payloadData(await upstream(`/api/${auditConfig.collection}:get?filter=${filter}&fields=${fields}`, ctx.env));
  return value?.id ? projectRecord(ctx, AUDIT_TYPE, value) : null;
}
async function auditsByOperationKey(ctx, key) {
  const auditConfig = item(ctx, AUDIT_TYPE);
  const params = new URLSearchParams({
    page: '1',
    pageSize: '200',
    sort: 'id',
    filter: JSON.stringify({ operation_key: key }),
    fields: auditConfig.logical_fields.join(','),
  });
  const payload = await upstream(`/api/${auditConfig.collection}:list?${params}`, ctx.env);
  const rows = payloadRows(payload).map((value) => projectRecord(ctx, AUDIT_TYPE, value));
  const total = Number(payload?.meta?.count ?? payload?.data?.meta?.count ?? rows.length);
  if (total > rows.length) fail('operation_history_too_large', 409);
  return rows;
}
async function digestKey(prefix, value, length = 24) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  const hash = [...new Uint8Array(bytes)].map((number) => number.toString(16).padStart(2, '0')).join('').slice(0, length);
  return `${prefix}:${hash}`;
}
async function pendingKey(key) { return digestKey('pending', key); }
async function createAudit(ctx, values) { const config = item(ctx, AUDIT_TYPE); const created = payloadData(await upstream(`/api/${config.collection}:create`, ctx.env, { method: 'POST', body: values })); if (!created?.id) fail('audit_identity_missing', 502); return exact(ctx, AUDIT_TYPE, created.id); }
function canonical(value) { if (Array.isArray(value)) return value.map(canonical); if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])); return value; }
function same(left, right) { return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right)); }
function parsed(value) { try { return JSON.parse(value); } catch { return null; } }
const DEFAULT_LEASE_MS = 30_000;
const receiptMeta = (audit) => parsed(audit?.after_snapshot)?.receipt ?? null;
const auditOrder = (audit) => Number(audit?.id) || 0;
const latestAudit = (audits) => [...audits].sort((left, right) => auditOrder(right) - auditOrder(left))[0] ?? null;
const errorCode = (cause) => {
  const code = String(cause?.message ?? 'internal_error').split(':', 1)[0];
  return /^[a-z0-9_]+$/.test(code) ? code : 'internal_error';
};
const errorRetryable = (cause) => cause?.retryable ?? [429, 502, 503, 504].includes(Number(cause?.status) || 500);
function optionDate(options) {
  const value = typeof options?.now === 'function' ? options.now() : new Date();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) fail('invalid_runtime_clock', 500);
  return date;
}
function requestId(options) { return String(options?.requestId || crypto.randomUUID()); }
function ownerToken(options) { return String(typeof options?.ownerTokenFactory === 'function' ? options.ownerTokenFactory() : crypto.randomUUID()); }
function requestMatches(audit, operation, type, snapshot) {
  return audit?.operation === operation && audit?.object_type === type && same(parsed(audit?.requested_change), snapshot);
}
function recordMatches(ctx, type, record, values) {
  const config = item(ctx, type);
  return Object.entries(values).every(([field, value]) => same(record[config.relations[field]?.foreign_key ?? field], value));
}
async function createAuditOnce(ctx, values) {
  try {
    return { audit: await createAudit(ctx, values), acquired: true };
  } catch (cause) {
    // NocoBase does not guarantee one HTTP status for every unique-key race:
    // depending on its validation/driver path it can return 422, 500, or lose
    // the response after persisting the row. The durable action_key is the
    // authority. Recover only when an exact row exists; otherwise preserve the
    // original upstream failure.
    const existing = await auditByKey(ctx, values.action_key).catch(() => null);
    if (!existing) throw cause;
    return { audit: existing, acquired: false };
  }
}
function auditValues({ actionKey, key, operation, type, recordId = null, projectId = 0, taskId = null, fieldName, before = null, requestSnapshot, after = null, result = 'failed' }) {
  return {
    action_key: actionKey,
    operation_key: key,
    operation,
    object_type: type,
    record_id: recordId === null || recordId === undefined ? null : String(recordId),
    project_id: String(projectId ?? 0),
    task_id: taskId === null || taskId === undefined ? null : String(taskId),
    field_name: fieldName,
    before_snapshot: before === null ? null : JSON.stringify(before),
    requested_change: JSON.stringify(requestSnapshot),
    after_snapshot: after === null ? null : JSON.stringify(after),
    result,
    approval_mode: 'native_ask',
  };
}
async function committedReplay(ctx, key, operation, type, snapshot, options) {
  const prior = await auditByKey(ctx, key);
  if (!prior) return null;
  if (prior.result !== 'success' || !requestMatches(prior, operation, type, snapshot)) fail('operation_key_conflict', 409);
  const receipt = await operationReceipt(ctx, key, options);
  return { prior, receipt, record: receipt.record };
}
async function assertKnownOperationMatches(ctx, key, operation, type, snapshot) {
  const audits = await auditsByOperationKey(ctx, key);
  if (audits.some((audit) => !requestMatches(audit, operation, type, snapshot))) fail('operation_key_conflict', 409);
  return audits;
}
async function acquireOperation(ctx, { key, operation, type, recordId = null, projectId = 0, taskId = null, fieldName, before = null, requestSnapshot }, options) {
  const replay = await committedReplay(ctx, key, operation, type, requestSnapshot, options);
  if (replay) return { replay };
  const current = optionDate(options);
  const leaseMs = Math.max(1_000, Number(options?.leaseMs) || DEFAULT_LEASE_MS);
  const pending = await pendingKey(key);
  let attempt = await auditByKey(ctx, pending);
  if (attempt && !requestMatches(attempt, operation, type, requestSnapshot)) fail('operation_key_conflict', 409);
  if (!attempt) {
    const token = ownerToken(options);
    const lease = {
      status: 'in_progress', kind: 'pending', request_id: requestId(options), owner_token: token,
      started_at: current.toISOString(), lease_expires_at: new Date(current.getTime() + leaseMs).toISOString(),
    };
    const created = await createAuditOnce(ctx, auditValues({ actionKey: pending, key, operation, type, recordId, projectId, taskId, fieldName: 'receipt:lease', before, requestSnapshot, after: { receipt: lease } }));
    attempt = created.audit;
    if (created.acquired) return { attempt, initialAttempt: attempt, owner: lease, recovered: false };
    if (!requestMatches(attempt, operation, type, requestSnapshot)) fail('operation_key_conflict', 409);
  }
  const audits = await auditsByOperationKey(ctx, key);
  if (audits.some((audit) => audit.field_name === 'receipt:indeterminate')) fail('operation_indeterminate', 409, false);
  if (audits.some((audit) => ['receipt:lease', 'receipt:recovery_lease'].includes(audit.field_name) && receiptMeta(audit)?.lease_expires_at && Date.parse(receiptMeta(audit).lease_expires_at) > current.getTime())) {
    fail('operation_in_progress', 409, true);
  }
  const bucket = Math.floor(current.getTime() / leaseMs);
  const recoveryKey = `${await digestKey('recovery', key)}:${bucket}`;
  const token = ownerToken(options);
  const lease = {
    status: 'in_progress', kind: 'recovery', request_id: requestId(options), owner_token: token,
    started_at: current.toISOString(), lease_expires_at: new Date(current.getTime() + leaseMs).toISOString(),
  };
  const recovered = await createAuditOnce(ctx, auditValues({ actionKey: recoveryKey, key, operation, type, recordId, projectId, taskId, fieldName: 'receipt:recovery_lease', before, requestSnapshot, after: { receipt: lease } }));
  if (!requestMatches(recovered.audit, operation, type, requestSnapshot)) fail('operation_key_conflict', 409);
  if (!recovered.acquired) fail('operation_in_progress', 409, true);
  return { attempt: recovered.audit, initialAttempt: attempt, owner: lease, recovered: true };
}
async function injectFault(options, point, details = {}) {
  if (options?.fault === `${point}:indeterminate`) fail('operation_indeterminate', 409, false);
  if (typeof options?.fault === 'function') await options.fault(point, details);
  else if (options?.fault === point) fail(`fault_injected_${point}`, 502, true);
}
async function recordFailure(ctx, owner, request, cause, options, recordId = null) {
  if (!owner?.owner) return null;
  const completed = optionDate(options).toISOString();
  const actionKey = `${await digestKey('failure', request.key)}:${(await digestKey('o', owner.owner.owner_token, 12)).split(':')[1]}`;
  const indeterminate = errorCode(cause) === 'operation_indeterminate';
  const failure = {
    status: indeterminate ? 'indeterminate' : 'failed', request_id: requestId(options), completed_at: completed,
    error_code: errorCode(cause), retryable: errorRetryable(cause),
  };
  try {
    return (await createAuditOnce(ctx, auditValues({
      actionKey, key: request.key, operation: request.operation, type: request.type,
      recordId: recordId ?? request.recordId, projectId: request.projectId, taskId: request.taskId,
      fieldName: indeterminate ? 'receipt:indeterminate' : 'receipt:failure', before: request.before, requestSnapshot: request.requestSnapshot,
      after: { receipt: failure },
    }))).audit;
  } catch {
    return null;
  }
}
async function writeCheckpoint(ctx, request, owner, record, options) {
  const actionKey = await digestKey('checkpoint', request.key);
  const checkpoint = {
    status: 'checkpoint', request_id: requestId(options), owner_token: owner.owner.owner_token,
    recorded_at: optionDate(options).toISOString(), record_id: String(record.id),
  };
  const created = await createAuditOnce(ctx, auditValues({
    actionKey, key: request.key, operation: request.operation, type: request.type,
    recordId: record.id, projectId: request.projectId, taskId: request.type === 'tasks' ? record.id : request.taskId,
    fieldName: 'receipt:checkpoint', before: request.before, requestSnapshot: request.requestSnapshot,
    after: { receipt: checkpoint, object_type: request.type, record },
  }));
  const existing = parsed(created.audit.after_snapshot);
  if (!requestMatches(created.audit, request.operation, request.type, request.requestSnapshot) || String(existing?.record?.id) !== String(record.id)) fail('operation_checkpoint_conflict', 409);
  return created.audit;
}
async function writeStarted(ctx, request, owner, options) {
  const actionKey = await digestKey('write_started', request.key);
  const receipt = { status: 'write_started', request_id: requestId(options), owner_token: owner.owner.owner_token, started_at: optionDate(options).toISOString() };
  const created = await createAuditOnce(ctx, auditValues({
    actionKey, key: request.key, operation: request.operation, type: request.type,
    recordId: request.recordId, projectId: request.projectId, taskId: request.taskId,
    fieldName: 'receipt:write_started', before: request.before, requestSnapshot: request.requestSnapshot,
    after: { receipt },
  }));
  if (!requestMatches(created.audit, request.operation, request.type, request.requestSnapshot)) fail('operation_key_conflict', 409);
  return created.audit;
}
async function writeSuccess(ctx, request, owner, record, options) {
  const completedAt = optionDate(options).toISOString();
  const success = {
    status: 'committed', request_id: requestId(options), started_at: owner.owner.started_at,
    completed_at: completedAt, record_id: String(record.id), ...(options?.deleted ? { deleted: true } : {}),
  };
  const created = await createAuditOnce(ctx, auditValues({
    actionKey: request.key, key: request.key, operation: request.operation, type: request.type,
    recordId: record.id, projectId: request.projectId, taskId: request.type === 'tasks' ? record.id : request.taskId,
    fieldName: request.fieldName, before: request.before, requestSnapshot: request.requestSnapshot,
    after: { receipt: success, object_type: request.type, record }, result: 'success',
  }));
  if (!requestMatches(created.audit, request.operation, request.type, request.requestSnapshot) || created.audit.result !== 'success') fail('operation_key_conflict', 409);
  return created.audit;
}
async function findCreateCandidate(ctx, type, normalized) {
  const config = item(ctx, type);
  const identities = config.fields.filter((field) => field.unique === true && field.writable === true && normalized[field.name] !== undefined);
  if (!identities.length) return null;
  const candidates = new Map();
  for (const field of identities) {
    const filterFieldName = config.relations[field.name]?.foreign_key ?? field.name;
    const found = await list(ctx, type, { filterOverride: { [filterFieldName]: normalized[field.name] }, pageSize: 2 });
    for (const record of found.items) candidates.set(String(record.id), record);
  }
  if (candidates.size > 1) fail('recovery_record_ambiguous', 409);
  const record = [...candidates.values()][0] ?? null;
  if (record && !recordMatches(ctx, type, record, normalized)) fail('operation_identity_conflict', 409);
  return record;
}
async function acquireCreateIdentityLock(ctx, request, owner, normalized, options) {
  const config = item(ctx, request.type);
  const identities = config.fields
    .filter((field) => field.unique === true && field.writable === true && normalized[field.name] !== undefined)
    .map((field) => [field.name, normalized[field.name]]);
  if (!identities.length) return null;
  const identity = Object.fromEntries(identities);
  const actionKey = await digestKey('identity', JSON.stringify(canonical({ object_type: request.type, identity })));
  const meta = { status: 'identity_locked', request_id: requestId(options), owner_token: owner.owner.owner_token, locked_at: optionDate(options).toISOString(), identity };
  const created = await createAuditOnce(ctx, auditValues({
    actionKey, key: request.key, operation: 'create', type: request.type,
    projectId: request.projectId, taskId: request.taskId, fieldName: 'receipt:identity_lock',
    requestSnapshot: request.requestSnapshot, after: { receipt: meta },
  }));
  if (created.audit.operation_key !== request.key || !requestMatches(created.audit, 'create', request.type, request.requestSnapshot)) fail('operation_identity_conflict', 409);
  return created.audit;
}
function hasCreateIdentity(ctx, type, normalized) {
  return item(ctx, type).fields.some((field) => field.unique === true && field.writable === true && normalized[field.name] !== undefined);
}
async function checkpointRecord(ctx, key, operation, type, snapshot) {
  const checkpoint = await auditByKey(ctx, await digestKey('checkpoint', key));
  if (!checkpoint) return null;
  if (!requestMatches(checkpoint, operation, type, snapshot)) fail('operation_key_conflict', 409);
  const recordId = parsed(checkpoint.after_snapshot)?.record?.id ?? checkpoint.record_id;
  if (!recordId) fail('operation_checkpoint_conflict', 409);
  return exact(ctx, type, recordId);
}
async function acquireVersionLock(ctx, request, owner, options) {
  const actionKey = await digestKey('version', `${request.type}:${request.recordId}:${request.expectedUpdatedAt}`);
  const meta = { status: 'version_locked', request_id: requestId(options), owner_token: owner.owner.owner_token, locked_at: optionDate(options).toISOString() };
  const created = await createAuditOnce(ctx, auditValues({
    actionKey, key: request.key, operation: 'update', type: request.type, recordId: request.recordId,
    projectId: request.projectId, taskId: request.taskId, fieldName: 'receipt:version_lock', before: request.before,
    requestSnapshot: request.requestSnapshot, after: { receipt: meta },
  }));
  if (created.audit.operation_key !== request.key || !requestMatches(created.audit, 'update', request.type, request.requestSnapshot)) fail('stale_record_version', 409);
  return created.audit;
}

async function operationReceipt(ctx, key, options = {}) {
  const audits = await auditsByOperationKey(ctx, operationKey(key));
  if (!audits.length) fail('operation_not_found', 404);
  const committed = latestAudit(audits.filter((audit) => audit.action_key === key && audit.result === 'success'));
  const attempts = audits.filter((audit) => ['receipt:lease', 'receipt:recovery_lease'].includes(audit.field_name));
  const baseAudit = committed ?? latestAudit(audits);
  const baseRequest = parsed(baseAudit?.requested_change) ?? {};
  const base = {
    operation_key: key,
    operation: baseAudit?.operation,
    object_type: baseAudit?.object_type,
    record_id: baseAudit?.record_id ?? null,
    attempt_audit_ids: attempts.map((audit) => audit.id),
  };
  if (committed) {
    const snapshot = parsed(committed.after_snapshot) ?? {};
    const meta = snapshot.receipt ?? {};
    const recordId = snapshot.record?.id ?? committed.record_id;
    if (meta.deleted === true) return {
      ...base, status: 'committed', record_id: String(recordId), audit_id: committed.id,
      request_id: meta.request_id ?? null, started_at: meta.started_at ?? receiptMeta(attempts[0])?.started_at ?? committed.createdAt,
      completed_at: meta.completed_at ?? committed.createdAt, retryable: false, deleted: true,
      deleted_record: snapshot.record ?? null,
    };
    const record = await exact(ctx, committed.object_type, recordId);
    return {
      ...base, status: 'committed', record_id: String(record.id), audit_id: committed.id,
      request_id: meta.request_id ?? null,
      started_at: meta.started_at ?? receiptMeta(attempts[0])?.started_at ?? committed.createdAt,
      completed_at: meta.completed_at ?? committed.createdAt,
      retryable: false, record,
    };
  }
  const failure = latestAudit(audits.filter((audit) => audit.field_name === 'receipt:failure'));
  const indeterminate = latestAudit(audits.filter((audit) => audit.field_name === 'receipt:indeterminate'));
  const checkpoint = latestAudit(audits.filter((audit) => audit.field_name === 'receipt:checkpoint'));
  const writeStarted = latestAudit(audits.filter((audit) => audit.field_name === 'receipt:write_started'));
  const latestLease = latestAudit(attempts);
  const stateAudit = latestAudit([indeterminate, failure, latestLease].filter(Boolean));
  if (stateAudit?.field_name === 'receipt:indeterminate') {
    const meta = receiptMeta(stateAudit) ?? {};
    return {
      ...base, status: 'indeterminate', record_id: stateAudit.record_id ?? base.record_id,
      failure_audit_id: stateAudit.id, request_id: meta.request_id ?? null,
      started_at: receiptMeta(attempts[0])?.started_at ?? stateAudit.createdAt,
      completed_at: meta.completed_at ?? stateAudit.createdAt, retryable: false,
      error: { code: 'operation_indeterminate' },
    };
  }
  if (stateAudit?.field_name === 'receipt:failure') {
    const meta = receiptMeta(stateAudit) ?? {};
    return {
      ...base, status: 'failed', record_id: stateAudit.record_id ?? base.record_id,
      failure_audit_id: stateAudit.id, request_id: meta.request_id ?? null,
      started_at: receiptMeta(attempts[0])?.started_at ?? stateAudit.createdAt,
      completed_at: meta.completed_at ?? stateAudit.createdAt,
      retryable: meta.retryable === true,
      error: { code: meta.error_code ?? 'internal_error' },
    };
  }
  const leaseExpiresAt = receiptMeta(latestLease)?.lease_expires_at;
  if (!checkpoint && writeStarted && (!leaseExpiresAt || Date.parse(leaseExpiresAt) <= optionDate(options).getTime())) {
    return {
      ...base, status: 'indeterminate', record_id: writeStarted.record_id ?? base.record_id,
      request_id: receiptMeta(writeStarted)?.request_id ?? null,
      started_at: receiptMeta(attempts[0])?.started_at ?? writeStarted.createdAt,
      completed_at: null, retryable: false, error: { code: 'operation_indeterminate' },
    };
  }
  const meta = receiptMeta(latestLease) ?? {};
  return {
    ...base, status: 'in_progress', request_id: meta.request_id ?? null,
    started_at: meta.started_at ?? latestLease?.createdAt,
    lease_expires_at: meta.lease_expires_at ?? null,
    retryable: true,
    request: baseRequest,
  };
}

async function createObject(ctx, type, key, values, options = {}) {
  const normalized = normalize(ctx, type, values, true);
  const identityBased = hasCreateIdentity(ctx, type, normalized);
  const requestSnapshot = { object_type: type, values: normalized };
  const replay = await committedReplay(ctx, key, 'create', type, requestSnapshot, options);
  if (replay) return { verified: true, relation_verified: true, replayed: true, operation: 'create', object_type: type, record: replay.record, audit: replay.prior, receipt: replay.receipt };
  const relation = await relationContext(ctx, type, normalized);
  await enforceState(ctx, type, normalized, null);
  const request = { key, operation: 'create', type, recordId: null, projectId: relation.project_id, taskId: null, fieldName: `object:${type}`, before: null, requestSnapshot };
  let owner;
  let record = null;
  let createdId = null;
  let checkpointed = false;
  let writeDispatched = false;
  try {
    owner = await acquireOperation(ctx, request, options);
    if (owner.replay) return { verified: true, relation_verified: true, replayed: true, operation: 'create', object_type: type, record: owner.replay.record, audit: owner.replay.prior, receipt: owner.replay.receipt };
    if (identityBased) await acquireCreateIdentityLock(ctx, request, owner, normalized, options);
    await injectFault(options, 'after_pending', { operation: 'create', object_type: type });
    if (identityBased) {
      record = await findCreateCandidate(ctx, type, normalized);
      if (record && !owner.recovered) fail('operation_identity_conflict', 409);
    } else if (owner.recovered) {
      record = await checkpointRecord(ctx, key, 'create', type, requestSnapshot);
      if (!record) {
        const history = await auditsByOperationKey(ctx, key);
        if (history.some((audit) => audit.field_name === 'receipt:write_started')) fail('operation_indeterminate', 409, false);
      }
    }
    if (!record) {
      const config = item(ctx, type);
      if (!identityBased) await writeStarted(ctx, request, owner, options);
      writeDispatched = true;
      const created = payloadData(await upstream(`/api/${config.collection}:create`, ctx.env, { method: 'POST', body: normalized }));
      if (!created?.id) fail('write_identity_missing', 502);
      createdId = created.id;
      await injectFault(options, 'after_business_write', { operation: 'create', object_type: type, record_id: createdId });
      record = await exact(ctx, type, createdId);
    }
    await injectFault(options, 'after_exact_readback', { operation: 'create', object_type: type, record_id: record.id });
    const readContext = await relationContext(ctx, type, associationValues(ctx, type, record));
    if (relation.project_id !== readContext.project_id) fail('relation_readback_mismatch', 409);
    request.projectId = readContext.project_id;
    await writeCheckpoint(ctx, request, owner, record, options);
    checkpointed = true;
    await injectFault(options, 'before_success_audit', { operation: 'create', object_type: type, record_id: record.id });
    const audit = await writeSuccess(ctx, request, owner, record, options);
    const receipt = await operationReceipt(ctx, key, options);
    return { verified: true, relation_verified: true, replayed: false, recovered: owner.recovered || createdId === null, operation: 'create', object_type: type, record, audit, attempt_audit_id: owner.attempt.id, receipt };
  } catch (cause) {
    const explicitWriteRejection = Number(cause?.status) >= 400 && Number(cause?.status) < 500;
    if (!identityBased && writeDispatched && !checkpointed && !explicitWriteRejection && errorCode(cause) !== 'operation_indeterminate') {
      cause = Object.assign(new Error('operation_indeterminate'), { status: 409, retryable: false });
    }
    await recordFailure(ctx, owner, request, cause, options, record?.id ?? createdId);
    throw cause;
  }
}

async function updateObject(ctx, type, id, key, changes, expectedUpdatedAt, options = {}) {
  const normalized = normalize(ctx, type, changes, false);
  const requestSnapshot = { object_type: type, id: Number(id), expected_updated_at: expectedUpdatedAt, changes: normalized };
  const replay = await committedReplay(ctx, key, 'update', type, requestSnapshot, options);
  if (replay) return { verified: true, relation_verified: true, replayed: true, operation: 'update', object_type: type, record: replay.record, audit: replay.prior, receipt: replay.receipt };
  let current = await exact(ctx, type, id);
  const initialMerged = { ...associationValues(ctx, type, current), ...current, ...normalized };
  const initialRelation = await relationContext(ctx, type, initialMerged);
  const request = { key, operation: 'update', type, recordId: Number(id), expectedUpdatedAt, projectId: initialRelation.project_id, taskId: type === 'tasks' ? id : null, fieldName: `object:${type}:${Object.keys(normalized).sort().join(',')}`, before: { object_type: type, record: current }, requestSnapshot };
  let owner;
  let record = current;
  try {
    owner = await acquireOperation(ctx, request, options);
    if (owner.replay) return { verified: true, relation_verified: true, replayed: true, operation: 'update', object_type: type, record: owner.replay.record, audit: owner.replay.prior, receipt: owner.replay.receipt };
    await injectFault(options, 'after_pending', { operation: 'update', object_type: type, record_id: Number(id) });
    const originalBefore = parsed(owner.initialAttempt?.before_snapshot)?.record ?? current;
    request.before = { object_type: type, record: originalBefore };
    const merged = { ...associationValues(ctx, type, current), ...current, ...normalized };
    const relation = await relationContext(ctx, type, merged);
    request.projectId = relation.project_id;
    await enforceState(ctx, type, merged, originalBefore);
    await acquireVersionLock(ctx, request, owner, options);
    const alreadyApplied = recordMatches(ctx, type, current, normalized);
    if (!alreadyApplied) {
      if (!expectedUpdatedAt || current.updatedAt !== expectedUpdatedAt) fail('stale_record_version', 409);
      const config = item(ctx, type);
      await upstream(`/api/${config.collection}:update/${encodeURIComponent(id)}`, ctx.env, { method: 'POST', body: normalized });
      await injectFault(options, 'after_business_write', { operation: 'update', object_type: type, record_id: Number(id) });
      current = await exact(ctx, type, id);
    }
    record = current;
    await injectFault(options, 'after_exact_readback', { operation: 'update', object_type: type, record_id: Number(id) });
    if (!recordMatches(ctx, type, record, normalized)) fail('write_readback_mismatch', 409);
    const readContext = await relationContext(ctx, type, associationValues(ctx, type, record));
    if (relation.project_id !== readContext.project_id) fail('relation_readback_mismatch', 409);
    request.projectId = readContext.project_id;
    await writeCheckpoint(ctx, request, owner, record, options);
    await injectFault(options, 'before_success_audit', { operation: 'update', object_type: type, record_id: Number(id) });
    const audit = await writeSuccess(ctx, request, owner, record, options);
    const receipt = await operationReceipt(ctx, key, options);
    return { verified: true, relation_verified: true, replayed: false, recovered: owner.recovered || alreadyApplied, operation: 'update', object_type: type, before: originalBefore, record, audit, attempt_audit_id: owner.attempt.id, receipt };
  } catch (cause) {
    await recordFailure(ctx, owner, request, cause, options, record?.id ?? id);
    throw cause;
  }
}

async function deleteObject(ctx, type, id, key, expectedUpdatedAt, options = {}) {
  ensureDeletable(ctx, type);
  if (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt) fail('expected_updated_at_required');
  const requestSnapshot = { object_type: type, id: Number(id), expected_updated_at: expectedUpdatedAt };
  await assertKnownOperationMatches(ctx, key, 'delete', type, requestSnapshot);
  const replay = await committedReplay(ctx, key, 'delete', type, requestSnapshot, options);
  if (replay) return { verified: true, replayed: true, operation: 'delete', object_type: type, deleted: true, before: replay.receipt.deleted_record, audit: replay.prior, receipt: replay.receipt };
  const priorReceipt = await operationReceipt(ctx, key, options).catch((cause) => {
    if (cause?.status === 404 && cause?.message === 'operation_not_found') return null;
    throw cause;
  });
  if (priorReceipt?.status === 'indeterminate') fail('operation_indeterminate', 409, false);
  let current = await exact(ctx, type, id);
  const relation = await relationContext(ctx, type, associationValues(ctx, type, current));
  const request = { key, operation: 'delete', type, recordId: Number(id), expectedUpdatedAt, projectId: relation.project_id, taskId: type === 'tasks' ? id : null, fieldName: `object:${type}:delete`, before: { object_type: type, record: current }, requestSnapshot };
  let owner;
  try {
    owner = await acquireOperation(ctx, request, options);
    if (owner.replay) return { verified: true, replayed: true, operation: 'delete', object_type: type, deleted: true, before: owner.replay.receipt.deleted_record, audit: owner.replay.prior, receipt: owner.replay.receipt };
    if (!expectedUpdatedAt || current.updatedAt !== expectedUpdatedAt) fail('stale_record_version', 409);
    await injectFault(options, 'after_pending', { operation: 'delete', object_type: type, record_id: Number(id) });
    await ensureNoInboundReferences(ctx, type, id);
    const config = item(ctx, type);
    await upstream(`/api/${config.collection}:destroy?filterByTk=${encodeURIComponent(id)}`, ctx.env, { method: 'POST', body: {} });
    await injectFault(options, 'after_business_write', { operation: 'delete', object_type: type, record_id: Number(id) });
    try { await exact(ctx, type, id); fail('delete_readback_mismatch', 409); } catch (cause) { if (cause?.message !== 'record_not_found') throw cause; }
    await injectFault(options, 'after_exact_readback', { operation: 'delete', object_type: type, record_id: Number(id) });
    const audit = await writeSuccess(ctx, request, owner, current, { ...options, deleted: true });
    const receipt = await operationReceipt(ctx, key, options);
    return { verified: true, replayed: false, operation: 'delete', object_type: type, deleted: true, before: current, audit, attempt_audit_id: owner.attempt.id, receipt };
  } catch (cause) {
    await recordFailure(ctx, owner, request, cause, options, current?.id ?? id);
    throw cause;
  }
}

async function body(request) { const text = await request.text(); if (new TextEncoder().encode(text).byteLength > MAX_BODY) fail('request_too_large', 413); try { const value = JSON.parse(text); if (!value || typeof value !== 'object' || Array.isArray(value)) fail('invalid_json'); return value; } catch (error) { if (error?.status) throw error; fail('invalid_json'); } }

export function v2OpenApi(origin) {
  const objectType = { type: 'string', description: 'Runtime object type. Call getBusinessObjectManifest first; the list expands without changing this Action schema.' };
  const json = (schema) => ({ 'application/json': { schema } });
  const error = { type: 'object', required: ['error'], properties: { error: { type: 'string' } } };
  const record = { type: 'object', additionalProperties: true };
  const manifestObject = {
    type: 'object', additionalProperties: true,
    properties: {
      label: { type: 'string' }, domain: { type: 'string' }, purpose: { type: 'string' }, access_profile: { type: 'string' },
      business_object: { type: 'boolean' }, title_field: { type: ['string', 'null'] }, queryable: { type: 'boolean' }, exact_readable: { type: 'boolean' },
      create_allowed: { type: 'boolean' }, update_allowed: { type: 'boolean' }, delete_allowed: { type: 'boolean' }, sensitive_level: { type: 'string' },
      idempotent_create_supported: { type: 'boolean' }, create_identity_fields: { type: 'array', items: { type: 'string' } }, create_recovery_mode: { type: 'string' },
      fields: { type: 'array', items: { type: 'string' } }, writable_fields: { type: 'array', items: { type: 'string' } },
      required_create: { type: 'array', items: { type: 'string' } }, actions: { type: 'array', items: { type: 'string' } },
      field_schema: { type: 'array', items: { type: 'object', additionalProperties: true } },
      enums: { type: 'object', additionalProperties: { type: 'array', items: {} } }, relations: { type: 'object', additionalProperties: true },
      query_fields: { type: 'array', items: { type: 'string' } }, sort_fields: { type: 'array', items: { type: 'string' } },
    },
  };
  const manifest = {
    type: 'object', required: ['registry_version', 'object_count', 'delete', 'system_admin', 'objects'],
    properties: {
      registry_version: { type: 'string' }, generated_at: { type: 'string', format: 'date-time' }, object_count: { type: 'integer' },
      delete: { type: 'boolean' }, system_admin: { type: 'boolean' }, objects: { type: 'object', additionalProperties: manifestObject },
    },
  };
  return { openapi: '3.1.0', info: { title: 'NocoBase Shared-Registry Business Object Action', version: SERVICE_VERSION, description: 'Runtime-registry data and safe frontend-view facts for approved isolated-staging business objects. Only registered business_rw objects with delete_allowed=true support consequential idempotent delete; system administration remains excluded.' }, servers: [{ url: origin }], components: { schemas: {}, securitySchemes: { actionKey: { type: 'http', scheme: 'bearer' } } }, security: [{ actionKey: [] }], paths: {
    '/v2/manifest': { get: { operationId: 'getBusinessObjectManifest', summary: 'List approved objects, fields, relations, enums and actions from the shared runtime registry', 'x-openai-isConsequential': false, parameters: [{ name: 'object_type', in: 'query', required: false, schema: objectType, description: 'Optional exact object type. Use it to return one object schema while object_count still reports the full registry size.' }], responses: { 200: { description: 'Capability manifest', content: json(manifest) }, 403: { description: 'Object not registered', content: json(error) } } } },
    '/v2/objects': {
      get: { operationId: 'queryBusinessObjects', summary: 'Query approved business objects with validated filters and sort', 'x-openai-isConsequential': false, parameters: [
        { name: 'object_type', in: 'query', required: true, schema: objectType }, { name: 'query', in: 'query', schema: { type: 'string' } }, { name: 'status', in: 'query', schema: { type: 'string' } },
        { name: 'project_id', in: 'query', schema: { type: 'integer' } }, { name: 'relation_name', in: 'query', schema: { type: 'string' } }, { name: 'relation_id', in: 'query', schema: { type: 'integer' } },
        { name: 'filters_json', in: 'query', schema: { type: 'string', description: 'JSON object of manifest-approved exact scalar filters.' } }, { name: 'sort', in: 'query', schema: { type: 'string', default: '-updatedAt' } },
        { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } }, { name: 'page_size', in: 'query', schema: { type: 'integer', default: 20, maximum: 50 } },
      ], responses: { 200: { description: 'Page of safe records', content: json({ type: 'object', required: ['registry_version', 'object_type', 'total', 'items'], properties: { registry_version: { type: 'string' }, object_type: { type: 'string' }, page: { type: 'integer' }, page_size: { type: 'integer' }, total: { type: 'integer' }, items: { type: 'array', items: record } } }) }, 403: { description: 'Object or field not allowed', content: json(error) } } },
      post: { operationId: 'createBusinessObject', summary: 'Create one approved business object; verify relation/readback and append audit', 'x-openai-isConsequential': true, requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['object_type', 'operation_key', 'values_json'], properties: { object_type: objectType, operation_key: { type: 'string', minLength: 8, maxLength: 120, pattern: '^[A-Za-z0-9._:-]+$', description: 'Unique idempotency key. Allowed characters: letters, digits, dot, underscore, colon and hyphen. Do not use spaces or plus signs.' }, values_json: { type: 'string', description: 'JSON object of manifest-approved writable fields. Writable manifest defaults are applied when omitted.' } } } } } }, responses: { 200: { description: 'Verified record and audit', content: json({ type: 'object', required: ['verified', 'operation', 'object_type', 'record', 'audit'], properties: { verified: { type: 'boolean' }, replayed: { type: 'boolean' }, relation_verified: { type: 'boolean' }, operation: { type: 'string' }, object_type: { type: 'string' }, record, audit: record } }) }, 409: { description: 'Idempotency conflict', content: json(error) } } },
    },
    '/v2/objects/{objectType}/{recordId}': {
      get: { operationId: 'getBusinessObjectExact', summary: 'Read one exact approved business object', 'x-openai-isConsequential': false, parameters: [{ name: 'objectType', in: 'path', required: true, schema: objectType }, { name: 'recordId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'Exact safe record', content: json({ type: 'object', required: ['registry_version', 'object_type', 'record'], properties: { registry_version: { type: 'string' }, object_type: { type: 'string' }, record } }) }, 404: { description: 'Record not found', content: json(error) } } },
      patch: { operationId: 'updateBusinessObject', summary: 'Update one approved business object with optimistic concurrency; verify relation/readback and append audit', 'x-openai-isConsequential': true, parameters: [{ name: 'objectType', in: 'path', required: true, schema: objectType }, { name: 'recordId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['operation_key', 'expected_updated_at', 'changes_json'], properties: { operation_key: { type: 'string', minLength: 8, maxLength: 120, pattern: '^[A-Za-z0-9._:-]+$', description: 'Unique idempotency key. Allowed characters: letters, digits, dot, underscore, colon and hyphen. Do not use spaces or plus signs.' }, expected_updated_at: { type: 'string', format: 'date-time' }, changes_json: { type: 'string', description: 'JSON object of manifest-approved writable fields.' } } } } } }, responses: { 200: { description: 'Verified updated record and audit', content: json({ type: 'object', required: ['verified', 'operation', 'object_type', 'record', 'audit'], properties: { verified: { type: 'boolean' }, replayed: { type: 'boolean' }, relation_verified: { type: 'boolean' }, operation: { type: 'string' }, object_type: { type: 'string' }, before: record, record, audit: record } }) }, 409: { description: 'Stale record version or idempotency conflict', content: json(error) } } },
      delete: { operationId: 'deleteBusinessObject', summary: 'Delete one registered business_rw object with delete_allowed=true, optimistic concurrency; preserve snapshot, audit and receipt', 'x-openai-isConsequential': true, parameters: [{ name: 'objectType', in: 'path', required: true, schema: objectType }, { name: 'recordId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['operation_key', 'expected_updated_at'], properties: { operation_key: { type: 'string', minLength: 8, maxLength: 120, pattern: '^[A-Za-z0-9._:-]+$' }, expected_updated_at: { type: 'string', format: 'date-time' } } } } } }, responses: { 200: { description: 'Committed delete receipt and preserved pre-delete snapshot', content: json(record) }, 404: { description: 'Record not found', content: json(error) }, 409: { description: 'Stale version, idempotency conflict, relation constraint, or indeterminate operation', content: json(error) } } },
    },
    ...dataApiPaths(),
    ...uiApiPaths(),
  } };
}

export async function handleV2(request, env) {
  const url = new URL(request.url);
  const ctx = await context(env);
  if (request.method === 'GET' && url.pathname === '/v2/manifest') {
    return { status: 200, value: getRegisteredManifest(ctx, url.searchParams.get('object_type') ?? '') };
  }
  if (request.method === 'GET' && url.pathname === '/v2/objects') return { status: 200, value: await list(ctx, url.searchParams.get('object_type'), { query: url.searchParams.get('query') ?? '', status: url.searchParams.get('status') ?? '', projectId: url.searchParams.get('project_id') ?? '', relationName: url.searchParams.get('relation_name') ?? '', relationId: url.searchParams.get('relation_id') ?? '', filtersJson: url.searchParams.get('filters_json') ?? '', sort: url.searchParams.get('sort') ?? '-updatedAt', page: url.searchParams.get('page'), pageSize: url.searchParams.get('page_size') }) };
  if (request.method === 'POST' && url.pathname === '/v2/objects') { const input = await body(request); return { status: 200, value: await createObject(ctx, input.object_type, operationKey(input.operation_key), parseJsonString(input.values_json, 'values_json')) }; }
  const match = url.pathname.match(/^\/v2\/objects\/([^/]+)\/(\d+)$/);
  if (request.method === 'GET' && match) return { status: 200, value: { registry_version: ctx.registry.version, object_type: match[1], record: await exact(ctx, match[1], match[2]) } };
  if (request.method === 'PATCH' && match) { const input = await body(request); return { status: 200, value: await updateObject(ctx, match[1], match[2], operationKey(input.operation_key), parseJsonString(input.changes_json, 'changes_json'), input.expected_updated_at) }; }
  if (request.method === 'DELETE' && match) { const input = await body(request); return { status: 200, value: await deleteObject(ctx, match[1], match[2], operationKey(input.operation_key), input.expected_updated_at) }; }
  fail('operation_not_allowed', 405);
}

export async function createRuntimeContext(env) {
  return context(env);
}

export function projectRegisteredFieldDisplayTitles(registry, collectionPayload) {
  const allowedByCollection = new Map(registry.entries.map((entry) => [
    entry.collection,
    new Set([
      ...entry.fields.map((field) => field.name),
      ...Object.values(entry.relations ?? {}).map((relation) => relation.foreign_key),
    ]),
  ]));
  const projected = {};
  for (const collection of payloadRows(collectionPayload)) {
    const allowedFields = allowedByCollection.get(collection?.name);
    if (!allowedFields) continue;
    const titles = {};
    for (const field of Array.isArray(collection.fields) ? collection.fields : []) {
      if (!allowedFields.has(field?.name)) continue;
      const title = typeof field?.uiSchema?.title === 'string' ? field.uiSchema.title.trim().slice(0, 160) : '';
      if (title) titles[field.name] = title;
    }
    projected[collection.name] = titles;
  }
  return projected;
}

export async function readRegisteredUiSource(ctx, { pageSchemaUid, contentSchemaUid }) {
  const filter = encodeURIComponent(JSON.stringify({ schemaUid: { $in: [pageSchemaUid, contentSchemaUid] } }));
  const fields = encodeURIComponent('id,parentId,type,title,schemaUid,hidden,hideInMenu,sort');
  const [routePayload, pageSchema, contentSchema, collectionMetadata] = await Promise.all([
    upstream(`/api/desktopRoutes:list?page=1&pageSize=20&sort=sort&filter=${filter}&fields=${fields}`, ctx.env),
    upstream(`/api/uiSchemas:getJsonSchema/${encodeURIComponent(pageSchemaUid)}`, ctx.env),
    upstream(`/api/uiSchemas:getJsonSchema/${encodeURIComponent(contentSchemaUid)}`, ctx.env),
    upstream('/api/collections:listMeta', ctx.env, {
      method: 'POST',
      body: {},
      maxResponseBytes: MAX_UI_COLLECTION_META_BYTES,
    }),
  ]);
  return {
    routes: payloadRows(routePayload),
    page_schema: payloadData(pageSchema),
    content_schema: payloadData(contentSchema),
    field_display_titles_by_collection: projectRegisteredFieldDisplayTitles(ctx.registry, collectionMetadata),
    effective_actions_by_block: null,
  };
}

export function getRegisteredManifest(ctx, requestedType = '') {
  const objects = Object.fromEntries(Object.entries(publicManifest(ctx.registry)).map(([type, value]) => {
    const config = item(ctx, type);
    const createIdentityFields = config.fields.filter((field) => field.unique === true && field.writable === true).map((field) => field.name);
    return [type, {
      ...value,
      idempotent_create_supported: value.create_allowed,
      create_identity_fields: value.create_allowed ? createIdentityFields : [],
      create_recovery_mode: !value.create_allowed ? 'not_creatable' : createIdentityFields.length ? 'unique_identity_or_checkpoint' : 'checkpoint_only_indeterminate_on_ambiguity',
    }];
  }));
  if (requestedType && !Object.hasOwn(objects, requestedType)) fail('object_type_not_allowed', 403);
  return {
    registry_version: ctx.registry.version,
    generated_at: ctx.registry.generatedAt,
    object_count: ctx.registry.entries.length,
    delete: false,
    system_admin: false,
    objects: requestedType ? { [requestedType]: objects[requestedType] } : objects,
  };
}

export async function listRegisteredObjects(ctx, type, options = {}) {
  return list(ctx, type, options);
}

export async function getRegisteredObjectExact(ctx, type, id) {
  return exact(ctx, type, id);
}

export function projectRegisteredRecord(ctx, type, value) {
  return projectRecord(ctx, type, value);
}

export async function createRegisteredObject(ctx, type, key, values, options = {}) {
  return createObject(ctx, type, operationKey(key), values, options);
}

export async function updateRegisteredObject(ctx, type, id, key, changes, expectedUpdatedAt, options = {}) {
  return updateObject(ctx, type, id, operationKey(key), changes, expectedUpdatedAt, options);
}

export async function deleteRegisteredObject(ctx, type, id, key, expectedUpdatedAt, options = {}) {
  return deleteObject(ctx, type, id, operationKey(key), expectedUpdatedAt, options);
}

export async function getRegisteredOperationReceipt(ctx, key, options = {}) {
  return operationReceipt(ctx, operationKey(key), options);
}
