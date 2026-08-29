import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const apiBase = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
const proxy = 'http://127.0.0.1:6789';
const keychainService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const readKey = execFileSync('security', [
  'find-generic-password', '-s', keychainService, '-a', 'unified_api_read_key', '-w',
], { encoding: 'utf8' }).trim();

assert.ok(readKey.length >= 32);

function request(path, query = {}) {
  const url = new URL(path, apiBase);
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value));
  }
  const output = execFileSync('curl', [
    '--silent', '--show-error', '--max-time', '45', '--proxy', proxy,
    '--header', 'Accept: application/json',
    '--header', `Authorization: Bearer ${readKey}`,
    '--write-out', '\n%{http_code}', url.toString(),
  ], { encoding: 'utf8', maxBuffer: 10_000_000 });
  const split = output.lastIndexOf('\n');
  const status = Number(output.slice(split + 1));
  const payload = JSON.parse(output.slice(0, split));
  assert.equal(status, 200, `${path} returned ${status}: ${JSON.stringify(payload)}`);
  return payload;
}

const manifest = request('/v2/data/manifest');
const pages = request('/v2/ui/pages');
const page = request('/v2/ui/pages/central_platform_home');
assert.equal(page.data.page_key, 'central_platform_home');

const tableSnapshots = [];
for (const block of page.data.blocks.filter((item) => item.kind === 'table')) {
  const query = {
    object_type: block.object_type,
    filters_json: block.default_filter.length
      ? JSON.stringify(Object.fromEntries(block.default_filter.map((filter) => [filter.field, filter.value])))
      : undefined,
    sort: block.default_sort.join(',') || undefined,
    page: 1,
    page_size: Math.min(block.page_size ?? 20, 20),
  };
  const data = request('/v2/data/objects', query).data;
  const visibleFieldNames = block.visible_fields.map((field) => field.field);
  const objectContract = manifest.data.objects[block.object_type];
  const relationForeignKeys = [...new Set(Object.values(objectContract?.relations ?? {})
    .map((relation) => relation.foreign_key)
    .filter(Boolean))];
  const firstResolvedRelations = {};
  for (const [logicalField, relation] of Object.entries(objectContract?.relations ?? {})) {
    const relatedId = data.items[0]?.[relation.foreign_key];
    if (relatedId === undefined || relatedId === null) {
      firstResolvedRelations[logicalField] = null;
      continue;
    }
    const related = request(`/v2/data/objects/${encodeURIComponent(relation.target_type)}/${encodeURIComponent(relatedId)}`).data.record;
    firstResolvedRelations[logicalField] = {
      id: related.id,
      display: related.name ?? related.title ?? related.rule_code ?? String(related.id),
    };
  }
  tableSnapshots.push({
    block_key: block.block_key,
    object_type: block.object_type,
    total: data.total,
    returned: data.items.length,
    visible_field_names: visibleFieldNames,
    first_raw_keys: Object.keys(data.items[0] ?? {}),
    first_relation_foreign_keys: Object.fromEntries(relationForeignKeys.map((field) => [
      field, data.items[0]?.[field] ?? null,
    ])),
    first_resolved_relations: firstResolvedRelations,
    first_rows: data.items.slice(0, 5).map((item) => Object.fromEntries([
      ['id', item.id],
      ...visibleFieldNames.map((field) => [field, item[field] ?? null]),
    ])),
  });
}

const fullSnapshot = {
  result: 'PASS',
  api: {
    base: apiBase,
    service_version: manifest.service_version,
    registry_version: manifest.registry_version,
    registry_object_count: Object.keys(manifest.data.objects).length,
  },
  pages: pages.data,
  page: page.data,
  table_snapshots: tableSnapshots,
  boundaries: {
    api_methods: ['GET'],
    writes: 0,
    production_touched: false,
    secret_values_recorded: false,
  },
};

if (process.argv.includes('--compact')) {
  console.log(JSON.stringify({
    result: fullSnapshot.result,
    api: fullSnapshot.api,
    page: {
      page_key: page.data.page_key,
      title: page.data.title,
      route: page.data.route,
      view_version: page.data.view_version,
      completeness: page.data.completeness,
      navigation: page.data.navigation,
      blocks: page.data.blocks.map((block) => ({
        order: block.order,
        kind: block.kind,
        title: block.title,
        object_type: block.object_type ?? null,
        visible_fields: block.visible_fields ?? null,
        default_filter: block.default_filter ?? null,
        default_sort: block.default_sort ?? null,
        page_size: block.page_size ?? null,
        configured_actions: block.configured_actions ?? null,
        effective_actions: block.effective_actions ?? null,
        effective_access_unknown: block.effective_access_unknown ?? null,
      })),
    },
    relation_contracts: Object.fromEntries([...new Set(page.data.blocks
      .map((block) => block.object_type)
      .filter(Boolean))].map((objectType) => [
      objectType, manifest.data.objects[objectType]?.relations ?? {},
    ])),
    table_snapshots: fullSnapshot.table_snapshots,
    boundaries: fullSnapshot.boundaries,
  }, null, 2));
} else {
  console.log(JSON.stringify(fullSnapshot, null, 2));
}
