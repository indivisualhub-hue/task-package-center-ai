import { ordinaryTextContractFor } from './text-policy.mjs';

const REGISTRY_COLLECTION = 'zt_ai_business_object_registry_v01';
const REGISTRY_FIELDS = ['object_type', 'collection_name', 'zh_name', 'domain', 'purpose', 'business_object', 'access_profile', 'title_field', 'schema_json', 'queryable', 'exact_readable', 'create_allowed', 'update_allowed', 'delete_allowed', 'sensitive_level', 'environment', 'registry_version', 'synced_at', 'active'];

const fail = (code, status = 502) => { throw Object.assign(new Error(code), { status }); };
const rows = (value) => Array.isArray(value?.data) ? value.data : Array.isArray(value?.data?.rows) ? value.data.rows : Array.isArray(value?.rows) ? value.rows : [];

function parseRow(row) {
  let schema;
  try { schema = JSON.parse(row.schema_json); } catch { fail('registry_schema_invalid'); }
  if (!row.object_type || !row.collection_name || !schema || !Array.isArray(schema.logical_fields)) fail('registry_row_invalid');
  return Object.freeze({
    objectType: row.object_type,
    collection: row.collection_name,
    label: row.zh_name,
    domain: row.domain,
    purpose: row.purpose,
    businessObject: row.business_object === true,
    accessProfile: row.access_profile,
    titleField: row.title_field,
    queryable: row.queryable === true,
    exactReadable: row.exact_readable === true,
    createAllowed: row.create_allowed === true,
    updateAllowed: row.update_allowed === true,
    deleteAllowed: row.business_object === true && row.access_profile === 'business_rw' && row.delete_allowed === true,
    sensitiveLevel: row.sensitive_level,
    registryVersion: row.registry_version,
    generatedAt: row.synced_at,
    ...schema,
  });
}

export async function loadRuntimeRegistry(upstream, environment = 'production') {
  const params = new URLSearchParams({
    page: '1', pageSize: '200', sort: 'object_type', fields: REGISTRY_FIELDS.join(','),
    filter: JSON.stringify({ environment, active: true }),
  });
  const payload = await upstream(`/api/${REGISTRY_COLLECTION}:list?${params}`);
  const entries = rows(payload).map(parseRow);
  if (!entries.length) fail('registry_empty');
  const versions = new Set(entries.map((entry) => entry.registryVersion));
  if (versions.size !== 1) fail('registry_version_inconsistent');
  const registry = new Map(entries.map((entry) => [entry.objectType, entry]));
  if (registry.size !== entries.length) fail('registry_object_type_duplicate');
  return Object.freeze({
    version: entries[0].registryVersion,
    generatedAt: entries.map((entry) => entry.generatedAt).sort().at(-1),
    entries,
    get(type) {
      const value = registry.get(type);
      if (!value) fail('object_type_not_allowed', 403);
      return value;
    },
    has(type) { return registry.has(type); },
  });
}

export function publicManifest(runtime) {
  return Object.fromEntries(runtime.entries.map((entry) => [entry.objectType, {
    label: entry.label,
    domain: entry.domain,
    purpose: entry.purpose,
    access_profile: entry.accessProfile,
    business_object: entry.businessObject,
    title_field: entry.titleField,
    queryable: entry.queryable,
    exact_readable: entry.exactReadable,
    create_allowed: entry.createAllowed,
    update_allowed: entry.updateAllowed,
    delete_allowed: entry.deleteAllowed,
    sensitive_level: entry.sensitiveLevel,
    fields: entry.output_fields,
    field_schema: entry.fields.map((field) => {
      const policy = ordinaryTextContractFor(entry, field);
      return policy ? { ...field, ...policy } : field;
    }),
    writable_fields: entry.createAllowed || entry.updateAllowed ? entry.writable_fields : [],
    required_create: entry.required_create,
    enums: entry.enums,
    relations: entry.relations,
    query_fields: entry.filter_fields,
    sort_fields: entry.sort_fields,
    actions: ['list', 'get', ...(entry.createAllowed ? ['create'] : []), ...(entry.updateAllowed ? ['update'] : []), ...(entry.deleteAllowed ? ['delete'] : [])],
  }]));
}

export { REGISTRY_COLLECTION, REGISTRY_FIELDS };
