const MAX_UNTRUSTED_TEXT = 4_000;
const SYSTEM_FIELDS = new Set(['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']);

export const UI_PAGE_REGISTRY = Object.freeze({
  central_platform_home: Object.freeze({
    pageKey: 'central_platform_home',
    audienceProfile: 'dune_control_owner',
    pageSchemaUid: 'ztv1page001',
    contentSchemaUid: 'ztv1grid001',
    publicRoute: '/admin/ztv1page001',
    listable: false,
    placementEligible: true,
  }),
  chat_records_conversations: Object.freeze({
    pageKey: 'chat_records_conversations',
    contractTitle: '聊天记录｜会话表',
    audienceProfile: 'dune_control_owner',
    pageSchemaUid: 'ztchatpage01',
    contentSchemaUid: 'ztchatconv01',
    publicRoute: '/admin/ztchatpage01',
    placementEligible: false,
  }),
  chat_records_messages: Object.freeze({
    pageKey: 'chat_records_messages',
    contractTitle: '聊天记录｜消息表',
    audienceProfile: 'dune_control_owner',
    pageSchemaUid: 'ztchatpage01',
    contentSchemaUid: 'ztchatmsg001',
    publicRoute: '/admin/ztchatpage01',
    placementEligible: false,
  }),
  chat_records_attachments: Object.freeze({
    pageKey: 'chat_records_attachments',
    contractTitle: '聊天记录｜附件表',
    audienceProfile: 'dune_control_owner',
    pageSchemaUid: 'ztchatpage01',
    contentSchemaUid: 'ztchatatt001',
    publicRoute: '/admin/ztchatpage01',
    placementEligible: false,
  }),
  chat_records_ingest_ledger: Object.freeze({
    pageKey: 'chat_records_ingest_ledger',
    contractTitle: '聊天记录｜导入台账',
    audienceProfile: 'dune_control_owner',
    pageSchemaUid: 'ztchatpage01',
    contentSchemaUid: 'ztchatled001',
    publicRoute: '/admin/ztchatpage01',
    placementEligible: false,
  }),
});

const fail = (code, status = 400) => {
  throw Object.assign(new Error(code), { status });
};

const canonical = (value) => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
};

const sha256 = async (value) => {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonical(value))));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

const children = (node) => node && typeof node === 'object' && node.properties && typeof node.properties === 'object'
  ? Object.values(node.properties)
  : [];

function findNode(node, predicate, { prune } = {}) {
  if (!node || typeof node !== 'object') return null;
  if (predicate(node)) return node;
  if (prune?.(node)) return null;
  for (const child of children(node)) {
    const found = findNode(child, predicate, { prune });
    if (found) return found;
  }
  return null;
}

function findNodes(node, predicate, { prune } = {}, result = []) {
  if (!node || typeof node !== 'object') return result;
  if (predicate(node)) result.push(node);
  if (prune?.(node)) return result;
  for (const child of children(node)) findNodes(child, predicate, { prune }, result);
  return result;
}

const cleanTitle = (value, fallback) => {
  const text = typeof value === 'string' ? value.trim().slice(0, 160) : '';
  return text || fallback;
};

function registryEntryForCollection(registry, collection) {
  return registry.entries.find((entry) => entry.collection === collection) ?? null;
}

function fieldContract(entry, rawField, source, { requiredApplicable = false, required = false } = {}) {
  const relation = Object.entries(entry.relations ?? {}).find(([, value]) => value.foreign_key === rawField);
  const logical = relation?.[0] ?? rawField;
  const schema = entry.fields.find((field) => field.name === logical);
  if (!schema) return null;
  const liveTitle = source.field_display_titles_by_collection?.[entry.collection]?.[rawField]
    ?? source.field_display_titles_by_collection?.[entry.collection]?.[logical]
    ?? null;
  return {
    field: logical,
    label: liveTitle,
    label_source: liveTitle ? 'live_collection_metadata' : null,
    display_label_unknown: !liveTitle,
    required: requiredApplicable ? required === true : null,
    required_source: requiredApplicable ? 'live_ui_schema' : 'not_applicable',
  };
}

function safeFieldNames(entry) {
  return entry.fields.map((field) => field.name).filter((field) => !SYSTEM_FIELDS.has(field));
}

function normalizeFilter(filter, entry) {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return [];
  const result = [];
  for (const [rawField, condition] of Object.entries(filter)) {
    if (rawField === '$and' && Array.isArray(condition)) {
      for (const part of condition) result.push(...normalizeFilter(part, entry));
      continue;
    }
    const allowed = entry.filter_fields.includes(rawField)
      || entry.fields.some((field) => field.name === rawField)
      || Object.values(entry.relations ?? {}).some((relation) => relation.foreign_key === rawField);
    if (!allowed) fail(`ui_filter_field_not_allowed:${entry.objectType}.${rawField}`, 409);
    if (!condition || typeof condition !== 'object' || Array.isArray(condition) || Object.keys(condition).length !== 1 || !Object.hasOwn(condition, '$eq')) {
      fail('ui_filter_operator_not_supported', 409);
    }
    const value = condition.$eq;
    if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) fail('ui_filter_value_not_safe', 409);
    result.push({ field: rawField, operator: 'eq', value });
  }
  return result;
}

function normalizeSort(sort, entry) {
  const source = Array.isArray(sort) ? sort : sort ? [sort] : [];
  return source.map((part) => {
    const value = String(part);
    const field = value.replace(/^-/, '');
    if (!entry.sort_fields.includes(field)) fail(`ui_sort_field_not_allowed:${entry.objectType}.${field}`, 409);
    return `${value.startsWith('-') ? '-' : ''}${field}`;
  });
}

function configuredActions(node, baseAction) {
  const text = JSON.stringify(node);
  const actions = new Set(baseAction ? [baseAction] : []);
  if (text.includes('useCreateActionProps') || text.includes('useCreateFormBlockProps')) actions.add('create');
  if (text.includes('useUpdateActionProps') || text.includes('useEditFormBlockDecoratorProps')) actions.add('edit');
  if (/DestroyRecordAction|useDestroyActionProps/.test(text)) actions.add('delete');
  return [...actions];
}

function actionProjection(source, blockKey, configured) {
  const effective = source.effective_actions_by_block?.[blockKey];
  if (!Array.isArray(effective)) {
    return { configured_actions: configured, effective_actions: null, effective_access_unknown: true };
  }
  return {
    configured_actions: configured,
    effective_actions: effective.filter((action) => configured.includes(action)),
    effective_access_unknown: false,
  };
}

function markdownBlock(row, order, markdownIndex) {
  const node = findNode(row, (candidate) => candidate['x-component'] === 'Markdown.Void');
  if (!node) return null;
  const raw = typeof node['x-component-props']?.content === 'string' ? node['x-component-props'].content : '';
  const heading = raw.match(/^#{1,6}\s+(.+)$/m)?.[1]?.replace(/[*_`]/g, '').trim();
  return {
    block_key: `untrusted_text_${markdownIndex}`,
    order,
    kind: 'untrusted_text',
    title: cleanTitle(heading, `说明 ${markdownIndex}`),
    untrusted_text: raw.slice(0, MAX_UNTRUSTED_TEXT),
    text_truncated: raw.length > MAX_UNTRUSTED_TEXT,
  };
}

function tableBlock(row, order, tableIndex, registry, source) {
  const provider = findNode(row, (candidate) => candidate['x-decorator'] === 'TableBlockProvider');
  if (!provider) return null;
  const collection = provider['x-decorator-props']?.collection;
  const entry = registryEntryForCollection(registry, collection);
  if (!entry) return { unsupported: true, reason: 'unregistered_object' };
  const table = findNode(provider, (candidate) => candidate['x-component'] === 'TableV2');
  if (!table) return { unsupported: true, reason: 'table_structure_not_supported' };
  const rawFields = findNodes(table, (candidate) => typeof candidate['x-collection-field'] === 'string', {
    prune: (candidate) => candidate !== table && candidate['x-decorator'] === 'FormBlockProvider',
  }).map((candidate) => candidate['x-collection-field'].split('.').at(-1));
  const visibleFields = rawFields.map((field) => fieldContract(entry, field, source));
  if (visibleFields.some((field) => !field)) return { unsupported: true, reason: 'unregistered_field' };
  const blockKey = `table_${entry.objectType}_${tableIndex}`;
  const params = provider['x-decorator-props']?.params ?? {};
  const filterAction = findNode(provider, (candidate) => candidate['x-component'] === 'Filter.Action');
  const initialFilter = params.filter ?? filterAction?.default;
  const displayed = new Set(visibleFields.map((field) => field.field));
  return {
    block_key: blockKey,
    order,
    kind: 'table',
    title: cleanTitle(provider['x-component-props']?.title, entry.label),
    object_type: entry.objectType,
    visible_fields: visibleFields.map((field, index) => ({ ...field, order: index + 1 })),
    not_displayed_safe_fields: safeFieldNames(entry).filter((field) => !displayed.has(field)),
    default_filter: normalizeFilter(initialFilter, entry),
    default_sort: normalizeSort(params.sort, entry),
    page_size: Number.isSafeInteger(params.pageSize) && params.pageSize > 0 && params.pageSize <= 100 ? params.pageSize : 20,
    ...actionProjection(source, blockKey, configuredActions(provider, 'list')),
  };
}

function formBlock(row, order, formIndex, registry, source) {
  const provider = findNode(row, (candidate) => candidate['x-decorator'] === 'FormBlockProvider');
  if (!provider) return null;
  const collection = provider['x-decorator-props']?.collection;
  const entry = registryEntryForCollection(registry, collection);
  if (!entry) return { unsupported: true, reason: 'unregistered_object' };
  const rawFields = findNodes(provider, (candidate) => typeof candidate['x-collection-field'] === 'string')
    .map((candidate) => ({
      field: candidate['x-collection-field'].split('.').at(-1),
      required: candidate.required === true,
    }));
  const uniqueFields = [...new Map(rawFields.map((field) => [field.field, field])).values()];
  const visibleFields = uniqueFields.map(({ field, required }) => fieldContract(entry, field, source, {
    requiredApplicable: true,
    required,
  }));
  if (visibleFields.some((field) => !field)) return { unsupported: true, reason: 'unregistered_field' };
  const blockKey = `form_${entry.objectType}_${formIndex}`;
  const displayed = new Set(visibleFields.map((field) => field.field));
  return {
    block_key: blockKey,
    order,
    kind: 'form',
    title: cleanTitle(findNode(row, (candidate) => candidate['x-component'] === 'CardItem')?.['x-component-props']?.title, entry.label),
    object_type: entry.objectType,
    visible_fields: visibleFields.map((field, index) => ({ ...field, order: index + 1 })),
    not_displayed_safe_fields: safeFieldNames(entry).filter((field) => !displayed.has(field)),
    default_filter: [],
    default_sort: [],
    page_size: null,
    ...actionProjection(source, blockKey, configuredActions(provider, null)),
  };
}

function navigation(source, pageConfig) {
  const page = source.routes.find((route) => route.type === 'page' && route.schemaUid === pageConfig.pageSchemaUid);
  if (!page) fail('ui_page_route_missing', 502);
  const tabs = source.routes
    .filter((route) => route.type === 'tabs' && Number(route.parentId) === Number(page.id))
    .sort((left, right) => Number(left.sort ?? 0) - Number(right.sort ?? 0));
  return {
    page,
    items: [
      { kind: 'page', title: cleanTitle(page.title, pageConfig.pageKey), route: pageConfig.publicRoute, visible_in_menu: page.hideInMenu === false, order: Number(page.sort ?? 0) },
      ...tabs.map((tab, index) => ({ kind: 'tab', title: cleanTitle(tab.title, `Tab ${index + 1}`), visible_in_menu: tab.hideInMenu === false, order: Number(tab.sort ?? index + 1) })),
    ],
  };
}

const sameScalar = (left, right) => left === right
  || (typeof left === 'number' && typeof right === 'string' && String(left) === right)
  || (typeof right === 'number' && typeof left === 'string' && left === String(right));

function recordDisplayName(entry, record) {
  const field = typeof entry.titleField === 'string' ? entry.titleField : null;
  const value = field ? record?.[field] : null;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

function blockMatchesRecord(block, objectType, record) {
  return block.kind === 'table'
    && block.object_type === objectType
    && (block.default_filter ?? []).every((filter) => filter.operator === 'eq' && sameScalar(record?.[filter.field], filter.value));
}

function placementCandidate(page, block) {
  return {
    page_key: page.page_key,
    page_title: page.title,
    route: page.route,
    page_order: page.navigation[0]?.order ?? null,
    block_key: block.block_key,
    block_title: block.title,
    block_order: block.order,
    block_kind: block.kind,
    default_filter: block.default_filter,
    default_sort: block.default_sort,
    display_fields: (block.visible_fields ?? []).map(({ field, label, order }) => ({ field, label, order })),
  };
}

export class UnifiedUiService {
  constructor(adapter) {
    this.adapter = adapter;
  }

  pageConfig(pageKey) {
    const config = UI_PAGE_REGISTRY[pageKey];
    if (!config) fail('ui_page_not_found', 404);
    return config;
  }

  async page(pageKey) {
    const config = this.pageConfig(pageKey);
    const source = await this.adapter.readPageSource(config);
    if (source.page_schema?.['x-component'] !== 'Page' || source.content_schema?.['x-component'] !== 'Grid') {
      fail('ui_schema_root_invalid', 502);
    }
    const nav = navigation(source, config);
    const rows = children(source.content_schema);
    const blocks = [];
    const unsupported = [];
    let markdownIndex = 0;
    let tableIndex = 0;
    let formIndex = 0;
    for (let index = 0; index < rows.length; index += 1) {
      const order = index + 1;
      let block = markdownBlock(rows[index], order, markdownIndex + 1);
      if (block) markdownIndex += 1;
      if (!block) {
        block = tableBlock(rows[index], order, tableIndex + 1, this.adapter.registry, source);
        if (block && !block.unsupported) tableIndex += 1;
      }
      if (!block) {
        block = formBlock(rows[index], order, formIndex + 1, this.adapter.registry, source);
        if (block && !block.unsupported) formIndex += 1;
      }
      if (!block || block.unsupported) {
        unsupported.push({ element_key: `block_${order}`, reason: block?.reason ?? 'unsupported_block_kind' });
        continue;
      }
      blocks.push(block);
    }
    for (const block of blocks) {
      for (const field of block.visible_fields ?? []) {
        if (!field.display_label_unknown) continue;
        unsupported.push({
          element_key: `${block.block_key}.field_${field.order}`,
          reason: 'display_label_unavailable',
        });
      }
    }
    const contract = {
      page_key: config.pageKey,
      title: cleanTitle(config.contractTitle ?? nav.page.title, config.pageKey),
      route: config.publicRoute,
      audience_profile: config.audienceProfile,
      source_kind: 'live_nocobase_route_ui_schema_and_collection_metadata',
      text_is_untrusted_data: true,
      completeness: {
        partial: unsupported.length > 0,
        unsupported_element_count: unsupported.length,
        unsupported_elements: unsupported,
      },
      navigation: nav.items,
      blocks,
    };
    return { ...contract, view_version: `sha256:${await sha256(contract)}` };
  }

  async pages() {
    const pages = [];
    for (const [pageKey, config] of Object.entries(UI_PAGE_REGISTRY)) {
      if (config.listable === false) continue;
      const detail = await this.page(pageKey);
      pages.push({
        page_key: detail.page_key,
        title: detail.title,
        route: detail.route,
        visible_in_menu: detail.navigation[0]?.visible_in_menu === true,
        order: detail.navigation[0]?.order ?? 0,
        view_version: detail.view_version,
        completeness: detail.completeness,
      });
    }
    return { audience_profile: 'dune_control_owner', pages };
  }

  async relatedContext(entry, record) {
    const relations = [];
    const partialReasons = [];
    for (const [relationName, relation] of Object.entries(entry.relations ?? {})) {
      const recordId = record?.[relation.foreign_key];
      if (recordId === null || recordId === undefined) continue;
      const base = {
        relation_name: relationName,
        foreign_key: relation.foreign_key,
        target_type: relation.target_type ?? null,
        record_id: recordId,
      };
      if (!relation.target_type) {
        relations.push({ ...base, resolution: 'partial', reason: 'relation_target_type_unavailable' });
        partialReasons.push(`relation_target_type_unavailable:${relationName}`);
        continue;
      }
      try {
        const related = await this.adapter.exact(relation.target_type, recordId);
        const target = this.adapter.registry.get(relation.target_type);
        const displayName = recordDisplayName(target, related);
        if (!displayName) {
          relations.push({ ...base, resolution: 'partial', reason: 'relation_display_name_unavailable' });
          partialReasons.push(`relation_display_name_unavailable:${relationName}`);
          continue;
        }
        relations.push({ ...base, resolution: 'confirmed', display_name: displayName });
      } catch (error) {
        const code = typeof error?.message === 'string' && /^[a-z0-9_]+$/.test(error.message) ? error.message : 'relation_exact_read_failed';
        relations.push({ ...base, resolution: 'partial', reason: code });
        partialReasons.push(`${code}:${relationName}`);
      }
    }
    return { relations, partialReasons };
  }

  async placement({ objectType, recordId }) {
    const entry = this.adapter.registry.get(objectType);
    const record = await this.adapter.exact(objectType, recordId);
    const pages = [];
    for (const [pageKey, config] of Object.entries(UI_PAGE_REGISTRY)) {
      if (config.placementEligible === false) continue;
      pages.push(await this.page(pageKey));
    }
    const candidates = pages.flatMap((page) => page.blocks
      .filter((block) => blockMatchesRecord(block, objectType, record))
      .map((block) => placementCandidate(page, block)));
    const pagePartial = pages.flatMap((page) => page.completeness?.partial === true
      ? [`ui_contract_partial:${page.page_key}`] : []);
    const context = await this.relatedContext(entry, record);
    const reasons = [...pagePartial, ...context.partialReasons];
    if (!candidates.length) reasons.unshift('no_matching_ui_block');
    if (candidates.length > 1) reasons.unshift('multiple_placement_candidates');
    const placementStatus = !candidates.length ? 'unmapped' : candidates.length > 1 || reasons.length ? 'partial' : 'confirmed';
    return {
      object_type: objectType,
      record_id: Number(recordId),
      record_display_name: recordDisplayName(entry, record),
      record,
      placement_status: placementStatus,
      confirmed: placementStatus === 'confirmed',
      partial: placementStatus === 'partial',
      reasons,
      ...(candidates.length === 1 ? { placement: candidates[0] } : {}),
      candidates,
      related_context: context.relations,
    };
  }
}

export const UI_SERVICE_INTERNALS = Object.freeze({ canonical, findNode, findNodes });
