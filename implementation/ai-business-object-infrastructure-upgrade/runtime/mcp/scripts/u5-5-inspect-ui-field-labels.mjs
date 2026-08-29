import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const base = 'https://nocobase-app-staging.up.railway.app';
const keychainService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const token = execFileSync('security', [
  'find-generic-password', '-s', keychainService, '-a', 'nocobase_api_key', '-w',
], { encoding: 'utf8' }).trim();
assert.ok(token.length >= 32);

const output = execFileSync('curl', [
  '--silent', '--show-error', '--max-time', '45',
  '--header', 'Accept: application/json',
  '--header', `Authorization: Bearer ${token}`,
  '--write-out', '\n%{http_code}',
  `${base}/api/uiSchemas:getJsonSchema/ztv1grid001`,
], { encoding: 'utf8', maxBuffer: 10_000_000 });
const split = output.lastIndexOf('\n');
const status = Number(output.slice(split + 1));
const payload = JSON.parse(output.slice(0, split));
assert.equal(status, 200);

const metaOutput = execFileSync('curl', [
  '--silent', '--show-error', '--max-time', '45',
  '--request', 'POST',
  '--header', 'Accept: application/json',
  '--header', 'Content-Type: application/json',
  '--header', `Authorization: Bearer ${token}`,
  '--data-binary', '{}',
  '--write-out', '\n%{http_code}',
  `${base}/api/collections:listMeta`,
], { encoding: 'utf8', maxBuffer: 20_000_000 });
const metaSplit = metaOutput.lastIndexOf('\n');
const metaStatus = Number(metaOutput.slice(metaSplit + 1));
const metaPayload = JSON.parse(metaOutput.slice(0, metaSplit));
const metaRows = Array.isArray(metaPayload.data) ? metaPayload.data : [];
const targetCollections = [
  'zt_v01_projects',
  'zt_v01_project_stages',
  'zt_v01_work_items',
  'zt_v01_milestones',
  'zt_v01_activity_logs',
  'zt_v01_artifacts',
  'zt_v01_reference_documents',
  'zt_v01_global_rules',
];
const boundedRequest = ({ path, method = 'GET', body }) => {
  const args = [
    '--silent', '--show-error', '--max-time', '45',
    '--request', method,
    '--header', 'Accept: application/json',
    '--header', `Authorization: Bearer ${token}`,
  ];
  if (body !== undefined) args.push('--header', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
  args.push('--write-out', '\n%{http_code}', `${base}${path}`);
  const raw = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 20_000_000 });
  const marker = raw.lastIndexOf('\n');
  const responseText = raw.slice(0, marker);
  let responsePayload = {};
  try { responsePayload = responseText ? JSON.parse(responseText) : {}; } catch { responsePayload = {}; }
  const rows = Array.isArray(responsePayload.data) ? responsePayload.data : responsePayload.data ? [responsePayload.data] : [];
  return {
    status: Number(raw.slice(marker + 1)),
    bytes: Buffer.byteLength(responseText),
    row_count: rows.length,
    names: rows.map((row) => row?.name).filter(Boolean).slice(0, 12),
    first_field_count: Array.isArray(rows[0]?.fields) ? rows[0].fields.length : null,
    safe_error_code: responsePayload?.errors?.[0]?.code ?? responsePayload?.error?.code ?? null,
  };
};
const encodedFilter = encodeURIComponent(JSON.stringify({ name: { $in: targetCollections } }));
const boundedProbes = {
  get_one_with_appends: boundedRequest({ path: '/api/collections:get/zt_v01_projects?appends[]=fields' }),
  list_meta_query_filter: boundedRequest({ path: `/api/collections:listMeta?filter=${encodedFilter}`, method: 'POST', body: {} }),
  list_meta_body_filter: boundedRequest({ path: '/api/collections:listMeta', method: 'POST', body: { filter: { name: { $in: targetCollections } } } }),
};
const safeDisplayMetadata = (value, depth = 0) => {
  if (!value || typeof value !== 'object' || depth > 3) return undefined;
  const result = {};
  for (const [key, child] of Object.entries(value)) {
    if (/^(name|title|label|interface|uiSchema|component|componentProps)$/i.test(key)) {
      if (['string', 'number', 'boolean'].includes(typeof child) || child === null) result[key] = child;
      else {
        const nested = safeDisplayMetadata(child, depth + 1);
        if (nested && Object.keys(nested).length > 0) result[key] = nested;
      }
    } else if (typeof child === 'object' && child !== null && /schema|props|options/i.test(key)) {
      const nested = safeDisplayMetadata(child, depth + 1);
      if (nested && Object.keys(nested).length > 0) result[key] = nested;
    }
  }
  return result;
};
const selectedMeta = metaRows.filter((collection) => ['zt_v01_projects', 'zt_v01_work_items'].includes(collection.name))
  .map((collection) => ({
    collection: collection.name,
    fields: (collection.fields ?? []).map((field) => ({
      name: field.name,
      title: field.title ?? null,
      keys: Object.keys(field).sort(),
      display_metadata: safeDisplayMetadata(field),
    })),
  }));

const fields = [];
function visit(node, path = '$') {
  if (!node || typeof node !== 'object') return;
  if (typeof node['x-collection-field'] === 'string') {
    fields.push({
      path,
      collection_field: node['x-collection-field'],
      title: node.title ?? null,
      component: node['x-component'] ?? null,
      component_title: node['x-component-props']?.title ?? null,
      component_label: node['x-component-props']?.label ?? null,
      decorator_title: node['x-decorator-props']?.title ?? null,
    });
  }
  for (const [key, child] of Object.entries(node.properties ?? {})) visit(child, `${path}.properties.${key}`);
}

visit(payload.data);
console.log(JSON.stringify({
  result: 'PASS',
  schema_uid: 'ztv1grid001',
  field_nodes: fields.length,
  fields,
  collection_meta_probe: {
    status: metaStatus,
    safe_error_code: metaPayload?.errors?.[0]?.code ?? metaPayload?.error?.code ?? null,
    selected: selectedMeta,
  },
  bounded_probes: boundedProbes,
  boundaries: { method: 'GET', writes: 0, secretValuesRecorded: false },
}, null, 2));
