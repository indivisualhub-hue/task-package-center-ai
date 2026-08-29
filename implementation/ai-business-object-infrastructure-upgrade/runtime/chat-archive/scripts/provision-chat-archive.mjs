import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHAT_COLLECTIONS,
  CHAT_COLLECTION_NAMES,
  contractSummary,
  descriptorFromMeta,
  registryVersion,
} from '../src/contract.mjs';
import { adminToken, listAll, payloadRows, request } from '../src/nocobase.mjs';

const execute = process.argv.includes('--execute');
const REGISTRY_COLLECTION = 'zt_ai_business_object_registry_v01';
const READONLY_ROLES = ['chatgpt_project_os_readonly_v01', 'chatgpt_action_task_rw_v01'];
const REGISTRY_FIELDS = [
  'id', 'object_type', 'collection_name', 'zh_name', 'domain', 'purpose', 'business_object',
  'access_profile', 'title_field', 'schema_json', 'queryable', 'exact_readable',
  'create_allowed', 'update_allowed', 'delete_allowed', 'sensitive_level', 'environment',
  'registry_version', 'synced_at', 'active',
];
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidenceDir = resolve(root, 'evidence');
const now = new Date().toISOString();

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function listMeta(token) {
  const response = await request('/api/collections:listMeta?pageSize=500', { token });
  return payloadRows(response.payload);
}

async function countRows(token, collection) {
  const response = await request(`/api/${collection}:list?page=1&pageSize=1&fields=id`, { token });
  const meta = response.payload?.meta ?? response.payload?.data?.meta ?? {};
  const count = Number(meta.count ?? meta.total ?? payloadRows(response.payload).length);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error(`row_count_invalid:${collection}`);
  return count;
}

async function readRoleResources(token, roleName) {
  const filter = encodeURIComponent(JSON.stringify({ roleName }));
  const response = await request(`/api/dataSourcesRolesResources:list?pageSize=500&filter=${filter}&appends=actions`, { token });
  return payloadRows(response.payload);
}

function permissionSignature(resources) {
  return resources.map((resource) => ({
    name: resource.name,
    dataSourceKey: resource.dataSourceKey ?? 'main',
    usingActionsConfig: resource.usingActionsConfig !== false,
    actions: (resource.actions ?? []).map((action) => ({
      name: action.name,
      fields: [...(action.fields ?? [])].sort(),
      scopeId: action.scopeId ?? null,
    })).sort((left, right) => left.name.localeCompare(right.name)),
  })).sort((left, right) => left.name.localeCompare(right.name));
}

function targetPermission(resources, descriptors) {
  const byCollection = new Map(descriptors.map((descriptor) => [descriptor.collection_name, descriptor]));
  const updated = resources.map((resource) => {
    const descriptor = byCollection.get(resource.name);
    if (!descriptor) {
      return {
        name: resource.name,
        dataSourceKey: resource.dataSourceKey ?? 'main',
        usingActionsConfig: resource.usingActionsConfig !== false,
        actions: (resource.actions ?? []).map((action) => ({
          name: action.name,
          fields: [...(action.fields ?? [])],
          ...(action.scopeId == null ? {} : { scopeId: action.scopeId }),
        })),
      };
    }
    return {
      name: resource.name,
      dataSourceKey: resource.dataSourceKey ?? 'main',
      usingActionsConfig: true,
      actions: [
        { name: 'list', fields: [...descriptor.schema.logical_fields] },
        { name: 'get', fields: [...descriptor.schema.logical_fields] },
      ],
    };
  });
  for (const descriptor of descriptors) {
    if (updated.some((resource) => resource.name === descriptor.collection_name)) continue;
    updated.push({
      name: descriptor.collection_name,
      dataSourceKey: 'main',
      usingActionsConfig: true,
      actions: [
        { name: 'list', fields: [...descriptor.schema.logical_fields] },
        { name: 'get', fields: [...descriptor.schema.logical_fields] },
      ],
    });
  }
  return updated;
}

function verifyMetadata(metadata) {
  const descriptors = [];
  for (const definition of CHAT_COLLECTIONS) {
    const meta = metadata.find((item) => item.name === definition.name);
    if (!meta) throw new Error(`collection_missing:${definition.name}`);
    if (meta.title !== definition.title || meta.titleField !== definition.titleField) {
      throw new Error(`collection_identity_mismatch:${definition.name}`);
    }
    const fields = new Map((meta.fields ?? []).map((field) => [field.name, field]));
    for (const expected of definition.fields) {
      const actual = fields.get(expected.name);
      if (!actual) throw new Error(`field_missing:${definition.name}:${expected.name}`);
      if (actual.type !== expected.type || actual.interface !== expected.interface) {
        throw new Error(`field_type_mismatch:${definition.name}:${expected.name}`);
      }
      if (expected.type === 'belongsTo') {
        if (
          actual.foreignKey !== expected.foreignKey
          || actual.target !== expected.target
          || actual.targetKey !== expected.targetKey
          || actual.onDelete !== 'RESTRICT'
          || actual.allowNull !== false
        ) throw new Error(`relation_mismatch:${definition.name}:${expected.name}`);
      }
    }
    for (const expected of definition.compatibilityFields ?? []) {
      const actual = fields.get(expected.name);
      if (!actual || actual.type !== expected.type || actual.interface !== expected.interface || actual.allowNull === false) {
        throw new Error(`compatibility_field_not_nullable:${definition.name}:${expected.name}`);
      }
    }
    const indexes = new Map((meta.indexes ?? []).map((index) => [index.name, index]));
    for (const expected of definition.indexes) {
      const actual = indexes.get(expected.name);
      if (!actual || JSON.stringify(actual.fields) !== JSON.stringify(expected.fields) || (actual.unique === true) !== expected.unique) {
        throw new Error(`index_mismatch:${definition.name}:${expected.name}`);
      }
    }
    descriptors.push({
      object_type: definition.objectType,
      collection_name: definition.name,
      zh_name: definition.label,
      domain: 'chat_archive_v1',
      purpose: definition.purpose,
      business_object: true,
      access_profile: 'business_read',
      title_field: definition.titleField,
      schema: descriptorFromMeta(definition, meta),
      queryable: true,
      exact_readable: true,
      create_allowed: false,
      update_allowed: false,
      delete_allowed: false,
      sensitive_level: 'bounded_business',
      environment: 'isolated_staging',
      active: true,
    });
  }
  return descriptors;
}

const token = await adminToken();
const [metadataBefore, registryBefore, roleResourcesBefore, countsBefore] = await Promise.all([
  listMeta(token),
  listAll(token, REGISTRY_COLLECTION, REGISTRY_FIELDS),
  Promise.all(READONLY_ROLES.map((role) => readRoleResources(token, role))),
  Promise.all(CHAT_COLLECTION_NAMES.map(async (collection) => [collection, await countRows(token, collection)])),
]);
const counts = Object.fromEntries(countsBefore);
if (Object.values(counts).some((count) => count !== 0)) throw new Error(`formal_chat_tables_not_empty:${JSON.stringify(counts)}`);

const beforeTargets = metadataBefore.filter((item) => CHAT_COLLECTION_NAMES.includes(item.name));
if (beforeTargets.length !== CHAT_COLLECTIONS.length) throw new Error('four_existing_collections_required');
const preflight = {
  result: 'PASS',
  mode: execute ? 'execute_requested' : 'dry_run',
  environment: 'isolated-staging',
  captured_at: now,
  row_counts: counts,
  registry_active_count: registryBefore.filter((row) => row.active === true && row.environment === 'isolated_staging').length,
  registry_version: registryBefore.find((row) => row.active === true && row.environment === 'isolated_staging')?.registry_version ?? null,
  role_permission_sha256: Object.fromEntries(READONLY_ROLES.map((role, index) => [role, hash(permissionSignature(roleResourcesBefore[index]))])),
  target_schema_before_sha256: hash(beforeTargets.map((item) => ({ name: item.name, title: item.title, titleField: item.titleField, fields: item.fields, indexes: item.indexes }))),
  target_contract: contractSummary(),
  planned_mutation: {
    collections: CHAT_COLLECTION_NAMES,
    registry_rows_replaced: CHAT_COLLECTIONS.map((definition) => definition.objectType),
    registry_version_markers_updated: registryBefore.filter((row) => row.active === true && row.environment === 'isolated_staging').length,
    readonly_roles: READONLY_ROLES,
    records: 0,
    production: 0,
  },
  secrets_recorded: false,
};

if (!execute) {
  console.log(JSON.stringify(preflight, null, 2));
  process.exit(0);
}

mkdirSync(evidenceDir, { recursive: true });
writeFileSync(resolve(evidenceDir, 'unit1-schema-before.json'), `${JSON.stringify({
  captured_at: now,
  collections: beforeTargets.map((item) => ({
    name: item.name,
    title: item.title,
    titleField: item.titleField,
    fields: item.fields,
    indexes: item.indexes,
  })),
  counts,
  secrets_recorded: false,
}, null, 2)}\n`, { mode: 0o600 });

for (const definition of CHAT_COLLECTIONS) {
  const current = metadataBefore.find((item) => item.name === definition.name);
  const currentFields = new Map((current?.fields ?? []).map((field) => [field.name, field]));
  const currentIndexes = new Map((current?.indexes ?? []).map((index) => [index.name, index]));
  const needsApply = !current
    || current.title !== definition.title
    || current.titleField !== definition.titleField
    || definition.fields.some((field) => {
      const actual = currentFields.get(field.name);
      return !actual || actual.type !== field.type || actual.interface !== field.interface;
    })
    || definition.indexes.some((index) => {
      const actual = currentIndexes.get(index.name);
      return !actual || JSON.stringify(actual.fields) !== JSON.stringify(index.fields) || (actual.unique === true) !== index.unique;
    });
  if (needsApply) {
    await request('/api/collections:apply', {
      method: 'POST',
      token,
      body: {
        name: definition.name,
        title: definition.title,
        template: 'general',
        titleField: definition.titleField,
        fields: [...definition.fields, ...(definition.compatibilityFields ?? [])],
        indexes: definition.indexes,
      },
    });
  }
  for (const compatibility of definition.compatibilityFields ?? []) {
    const actual = currentFields.get(compatibility.name);
    if (!actual?.key) throw new Error(`compatibility_field_key_missing:${definition.name}:${compatibility.name}`);
    if (actual.allowNull === false) {
      await request(`/api/fields:update?filterByTk=${encodeURIComponent(actual.key)}`, {
        method: 'POST', token, body: { allowNull: true, validators: [] },
      });
    }
  }
}

const metadataAfterSchema = await listMeta(token);
const descriptors = verifyMetadata(metadataAfterSchema);
const newRegistryVersion = registryVersion(registryBefore, descriptors);
const syncedAt = new Date().toISOString();
const targetByType = new Map(descriptors.map((descriptor) => [descriptor.object_type, descriptor]));
const activeRegistry = registryBefore.filter((row) => row.active === true && row.environment === 'isolated_staging');
if (activeRegistry.length !== 9) throw new Error(`unexpected_registry_count:${activeRegistry.length}`);

for (const row of activeRegistry) {
  const target = targetByType.get(row.object_type);
  const body = target ? {
    collection_name: target.collection_name,
    zh_name: target.zh_name,
    domain: target.domain,
    purpose: target.purpose,
    business_object: true,
    access_profile: 'business_read',
    title_field: target.title_field,
    schema_json: JSON.stringify(target.schema),
    queryable: true,
    exact_readable: true,
    create_allowed: false,
    update_allowed: false,
    delete_allowed: false,
    sensitive_level: 'bounded_business',
    environment: 'isolated_staging',
    registry_version: newRegistryVersion,
    synced_at: syncedAt,
    active: true,
  } : { registry_version: newRegistryVersion, synced_at: syncedAt };
  await request(`/api/${REGISTRY_COLLECTION}:update/${encodeURIComponent(row.id)}`, { method: 'POST', token, body });
}

const permissionApply = {};
for (let index = 0; index < READONLY_ROLES.length; index += 1) {
  const role = READONLY_ROLES[index];
  const resources = targetPermission(roleResourcesBefore[index], descriptors);
  await request(`/api/roles:applyDataPermissions?filterByTk=${encodeURIComponent(role)}`, {
    method: 'POST', token, body: { dataSourceKey: 'main', resources },
  });
  permissionApply[role] = { resource_count: resources.length };
}

const [metadataAfter, registryAfter, roleResourcesAfter, countsAfterPairs] = await Promise.all([
  listMeta(token),
  listAll(token, REGISTRY_COLLECTION, REGISTRY_FIELDS),
  Promise.all(READONLY_ROLES.map((role) => readRoleResources(token, role))),
  Promise.all(CHAT_COLLECTION_NAMES.map(async (collection) => [collection, await countRows(token, collection)])),
]);
const descriptorsAfter = verifyMetadata(metadataAfter);
const countsAfter = Object.fromEntries(countsAfterPairs);
if (Object.values(countsAfter).some((count) => count !== 0)) throw new Error(`schema_change_wrote_records:${JSON.stringify(countsAfter)}`);
const activeAfter = registryAfter.filter((row) => row.active === true && row.environment === 'isolated_staging');
if (activeAfter.length !== 9 || new Set(activeAfter.map((row) => row.registry_version)).size !== 1 || activeAfter[0].registry_version !== newRegistryVersion) {
  throw new Error('registry_readback_failed');
}
for (const descriptor of descriptorsAfter) {
  const row = activeAfter.find((item) => item.object_type === descriptor.object_type);
  if (!row || row.collection_name !== descriptor.collection_name || row.domain !== 'chat_archive_v1') throw new Error(`registry_target_missing:${descriptor.object_type}`);
  if (row.create_allowed || row.update_allowed || row.delete_allowed || row.access_profile !== 'business_read') throw new Error(`registry_not_readonly:${descriptor.object_type}`);
}

const permissionReadback = {};
for (let index = 0; index < READONLY_ROLES.length; index += 1) {
  const role = READONLY_ROLES[index];
  const beforeUntouched = permissionSignature(roleResourcesBefore[index]).filter((resource) => !CHAT_COLLECTION_NAMES.includes(resource.name));
  const afterSignature = permissionSignature(roleResourcesAfter[index]);
  const afterUntouched = afterSignature.filter((resource) => !CHAT_COLLECTION_NAMES.includes(resource.name));
  if (JSON.stringify(beforeUntouched) !== JSON.stringify(afterUntouched)) throw new Error(`unrelated_permission_drift:${role}`);
  const targets = afterSignature.filter((resource) => CHAT_COLLECTION_NAMES.includes(resource.name));
  if (targets.length !== 4 || targets.some((resource) => JSON.stringify(resource.actions.map((action) => action.name)) !== JSON.stringify(['get', 'list']))) {
    throw new Error(`readonly_permission_failed:${role}`);
  }
  permissionReadback[role] = {
    before_sha256: hash(permissionSignature(roleResourcesBefore[index])),
    after_sha256: hash(afterSignature),
    targets: targets.map((resource) => ({ name: resource.name, actions: resource.actions.map((action) => action.name) })),
  };
}

const result = {
  result: 'PASS',
  unit: 'table_structure_and_permissions',
  environment: 'isolated-staging',
  executed_at: syncedAt,
  preflight,
  registry: {
    object_count: activeAfter.length,
    before_version: preflight.registry_version,
    after_version: newRegistryVersion,
    four_chat_objects_readonly: true,
  },
  permissions: permissionReadback,
  tables: contractSummary(),
  row_counts_after: countsAfter,
  relationship_delete_policy: 'RESTRICT',
  ordinary_ai_access: 'list_get_only',
  importer_access: 'local_controlled_admin_only_not_exposed_as_ai_tool',
  rollback: {
    automatic: false,
    reason: '字段合同完成后可能承载正式记录；仅可在四表仍为0且按unit1-schema-before.json精确审查后回退。',
    previous_schema_snapshot: 'evidence/unit1-schema-before.json',
  },
  mutation: {
    collections_updated: 4,
    registry_targets_updated: 4,
    registry_version_markers_updated: activeAfter.length,
    readonly_roles_updated: READONLY_ROLES.length,
    records: 0,
    production: 0,
  },
  secrets_recorded: false,
};
writeFileSync(resolve(evidenceDir, 'unit1-schema-permissions.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify(result, null, 2));
