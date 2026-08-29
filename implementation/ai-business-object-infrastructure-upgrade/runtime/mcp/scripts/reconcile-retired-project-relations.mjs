import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const execute = process.argv.includes('--execute');
const evidenceArg = process.argv.find((arg) => arg.startsWith('--evidence-dir='));
const evidenceDir = evidenceArg
  ? resolve(process.cwd(), evidenceArg.slice('--evidence-dir='.length))
  : resolve(here, '..', 'evidence', 'program-alignment-20260830');
const evidencePath = resolve(evidenceDir, 'registry-project-relation-reconciliation.json');
const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const keychainService = 'com.indivisual.nocobase.staging.20260809';
const registryCollection = 'zt_ai_business_object_registry_v01';
const environment = 'isolated_staging';
const legacyProjectRef = 'central_projects/381884098084865';
const targetObjects = Object.freeze({
  conversation_test_events: {
    collection: 'zt_chat_test_v01_events',
    protectedFields: 'id,legacy_project_ref,content_sha256,content_bytes',
  },
  conversation_test_ingest_runs: {
    collection: 'zt_chat_test_v01_ingest_runs',
    protectedFields: 'id,legacy_project_ref,canonical_sha256,canonical_bytes',
  },
  conversation_test_threads: {
    collection: 'zt_chat_test_v01_threads',
    protectedFields: 'id,legacy_project_ref,canonical_sha256,canonical_bytes',
  },
});

const rows = (payload) => Array.isArray(payload?.data)
  ? payload.data
  : Array.isArray(payload?.data?.rows)
    ? payload.data.rows
    : [];
const secret = (account) => execFileSync(
  'security', ['find-generic-password', '-s', keychainService, '-a', account, '-w'], { encoding: 'utf8' },
).trim();
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unique = (items) => [...new Set(items)];

function insertBeforeTimestamps(items, value) {
  const filtered = unique(items.filter((item) => item !== 'project' && item !== 'project_id' && item !== value));
  const index = filtered.findIndex((item) => item === 'createdAt' || item === 'updatedAt');
  if (index < 0) return [...filtered, value];
  return [...filtered.slice(0, index), value, ...filtered.slice(index)];
}

export function reconcileSchema(input) {
  const schema = structuredClone(input);
  schema.logical_fields = insertBeforeTimestamps(schema.logical_fields ?? [], 'legacy_project_ref');
  schema.output_fields = insertBeforeTimestamps(schema.output_fields ?? [], 'legacy_project_ref');
  schema.filter_fields = insertBeforeTimestamps(schema.filter_fields ?? [], 'legacy_project_ref');
  schema.sort_fields = insertBeforeTimestamps(schema.sort_fields ?? [], 'legacy_project_ref');
  schema.relations = Object.fromEntries(Object.entries(schema.relations ?? {}).filter(([name, relation]) => (
    name !== 'project' && relation?.foreign_key !== 'project_id'
  )));
  const retainedFields = (schema.fields ?? []).filter((field) => (
    field.name !== 'project' && field.name !== 'project_id' && field.relation?.foreign_key !== 'project_id'
      && field.name !== 'legacy_project_ref'
  ));
  const descriptor = {
    name: 'legacy_project_ref',
    title: 'Legacy project reference',
    type: 'string',
    interface: 'input',
    required: false,
    nullable: true,
    unique: false,
    default: null,
    enum: [],
    writable: false,
    relation: null,
  };
  const timestampIndex = retainedFields.findIndex((field) => field.name === 'createdAt' || field.name === 'updatedAt');
  schema.fields = timestampIndex < 0
    ? [...retainedFields, descriptor]
    : [...retainedFields.slice(0, timestampIndex), descriptor, ...retainedFields.slice(timestampIndex)];
  return schema;
}

export function schemaIsReconciled(schema) {
  const arrays = ['logical_fields', 'output_fields', 'filter_fields', 'sort_fields'];
  return arrays.every((name) => (schema[name] ?? []).includes('legacy_project_ref')
      && !(schema[name] ?? []).includes('project')
      && !(schema[name] ?? []).includes('project_id'))
    && !Object.entries(schema.relations ?? {}).some(([name, relation]) => name === 'project' || relation?.foreign_key === 'project_id')
    && (schema.fields ?? []).some((field) => field.name === 'legacy_project_ref' && field.writable === false)
    && !(schema.fields ?? []).some((field) => field.name === 'project' || field.name === 'project_id' || field.relation?.foreign_key === 'project_id');
}

export function calculateRegistryVersion(registryRows) {
  const projection = registryRows.map((row) => ({
    object_type: row.object_type,
    collection_name: row.collection_name,
    access_profile: row.access_profile,
    active: row.active === true,
    schema: JSON.parse(row.schema_json),
  })).sort((left, right) => left.object_type.localeCompare(right.object_type));
  return `bo-registry-sha256-${digest(projection).slice(0, 24)}`;
}

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Timezone': '+09:00',
      'X-Locale': 'zh-CN',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let payload = {};
  try { payload = text ? JSON.parse(text) : {}; } catch {}
  if (!response.ok) throw new Error(`${method}_${path}_${response.status}`);
  return payload;
}

async function signIn() {
  const payload = await request('/api/auth:signIn', {
    method: 'POST',
    body: { account: secret('admin_username'), password: secret('admin_password') },
  });
  const token = payload?.data?.token;
  if (!token) throw new Error('admin_token_missing');
  return token;
}

async function readRegistry(token) {
  const fields = ['id', 'object_type', 'collection_name', 'schema_json', 'access_profile', 'active', 'environment', 'registry_version', 'synced_at'];
  const payload = await request(`/api/${registryCollection}:list?pageSize=200&sort=object_type&fields=${encodeURIComponent(fields.join(','))}`, { token });
  return rows(payload).filter((row) => row.environment === environment && row.active === true);
}

async function protectedFingerprint(token) {
  const output = {};
  for (const [objectType, config] of Object.entries(targetObjects)) {
    const payload = await request(`/api/${config.collection}:list?pageSize=1000&sort=id&fields=${encodeURIComponent(config.protectedFields)}`, { token });
    const items = rows(payload);
    output[objectType] = {
      count: items.length,
      legacy_project_ref_count: items.filter((item) => item.legacy_project_ref === legacyProjectRef).length,
      projection_sha256: digest(items),
      content_bytes: objectType === 'conversation_test_events'
        ? items.reduce((sum, item) => sum + Number(item.content_bytes ?? 0), 0)
        : undefined,
    };
  }
  return output;
}

async function verifyLiveMetadata(token) {
  for (const config of Object.values(targetObjects)) {
    const metadata = rows(await request(`/api/collections/${config.collection}/fields:list?pageSize=200`, { token }));
    if (metadata.some((field) => field.name === 'project' || field.foreignKey === 'project_id')) throw new Error(`live_project_relation_present_${config.collection}`);
    if (!metadata.some((field) => field.name === 'legacy_project_ref' && field.type === 'string')) throw new Error(`legacy_project_ref_missing_${config.collection}`);
  }
}

async function main() {
  mkdirSync(evidenceDir, { recursive: true });
  const token = await signIn();
  await verifyLiveMetadata(token);
  const beforeRegistry = await readRegistry(token);
  if (beforeRegistry.length !== 9) throw new Error(`registry_count_${beforeRegistry.length}`);
  if (new Set(beforeRegistry.map((row) => row.registry_version)).size !== 1) throw new Error('registry_version_inconsistent_before');
  const targetTypes = new Set(Object.keys(targetObjects));
  if (beforeRegistry.filter((row) => targetTypes.has(row.object_type)).length !== targetTypes.size) throw new Error('target_registry_rows_missing');
  const beforeFingerprint = await protectedFingerprint(token);
  if (Object.values(beforeFingerprint).some((item) => item.count !== item.legacy_project_ref_count)) throw new Error('legacy_project_ref_value_drift');
  if (beforeFingerprint.conversation_test_events.count !== 431
    || beforeFingerprint.conversation_test_ingest_runs.count !== 1
    || beforeFingerprint.conversation_test_threads.count !== 1
    || beforeFingerprint.conversation_test_events.content_bytes !== 366748) throw new Error('protected_baseline_drift');

  const desiredRows = beforeRegistry.map((row) => {
    if (!targetTypes.has(row.object_type)) return { ...row };
    return { ...row, schema_json: JSON.stringify(reconcileSchema(JSON.parse(row.schema_json))) };
  });
  const registryVersion = calculateRegistryVersion(desiredRows);
  const schemaUpdates = desiredRows.filter((row) => {
    const before = beforeRegistry.find((item) => String(item.id) === String(row.id));
    return row.schema_json !== before.schema_json;
  });
  const evidence = {
    result: execute ? 'RUNNING' : 'DRY_RUN_PASS',
    captured_at: new Date().toISOString(),
    environment,
    boundaries: { production_mutations: 0, cloudflare_mutations: 0, business_record_mutations: 0, deletes: 0 },
    before_registry_version: beforeRegistry[0].registry_version,
    desired_registry_version: registryVersion,
    planned_schema_updates: schemaUpdates.map((row) => row.object_type),
    planned_registry_version_updates: beforeRegistry.filter((row) => row.registry_version !== registryVersion).length,
    before_fingerprint: beforeFingerprint,
    rollback_rows: beforeRegistry,
    secrets_recorded: false,
  };
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  if (!execute) {
    console.log(JSON.stringify({ ...evidence, rollback_rows: undefined }, null, 2));
    return;
  }

  for (const row of schemaUpdates) {
    await request(`/api/${registryCollection}:update/${encodeURIComponent(row.id)}`, {
      method: 'POST', token, body: { schema_json: row.schema_json },
    });
  }
  const syncedAt = new Date().toISOString();
  const filter = encodeURIComponent(JSON.stringify({ environment, active: true }));
  await request(`/api/${registryCollection}:update?filter=${filter}`, {
    method: 'POST', token, body: { registry_version: registryVersion, synced_at: syncedAt },
  });

  const afterRegistry = await readRegistry(token);
  if (afterRegistry.length !== 9 || afterRegistry.some((row) => row.registry_version !== registryVersion)) throw new Error('registry_version_readback_failed');
  for (const row of afterRegistry.filter((item) => targetTypes.has(item.object_type))) {
    if (!schemaIsReconciled(JSON.parse(row.schema_json))) throw new Error(`schema_readback_failed_${row.object_type}`);
  }
  const afterFingerprint = await protectedFingerprint(token);
  if (JSON.stringify(afterFingerprint) !== JSON.stringify(beforeFingerprint)) throw new Error('protected_data_changed');
  evidence.result = 'PASS';
  evidence.completed_at = new Date().toISOString();
  evidence.after_registry_version = registryVersion;
  evidence.after_fingerprint = afterFingerprint;
  evidence.mutations = { schema_rows: schemaUpdates.length, registry_version_rows: 9, business_records: 0, deletes: 0, production: 0 };
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  console.log(JSON.stringify({ ...evidence, rollback_rows: undefined }, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
