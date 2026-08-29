import { UnifiedDataService } from './data-service.mjs';
import {
  createRegisteredObject,
  deleteRegisteredObject,
  createRuntimeContext,
  getRegisteredManifest,
  getRegisteredObjectExact,
  getRegisteredOperationReceipt,
  listRegisteredObjects,
  updateRegisteredObject,
} from './v2.mjs';
import { SERVICE_VERSION } from './version.mjs';

const MAX_BODY = 1024 * 1024;
const MAX_CURSOR = 2_000;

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

const base64UrlEncode = (value) => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

const base64UrlDecode = (value) => {
  if (typeof value !== 'string' || !value || value.length > MAX_CURSOR || !/^[A-Za-z0-9_-]+$/.test(value)) fail('invalid_cursor');
  try {
    const padded = `${value.replace(/-/g, '+').replace(/_/g, '/')}${'='.repeat((4 - (value.length % 4)) % 4)}`;
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('invalid_cursor');
    return parsed;
  } catch (error) {
    if (error?.status) throw error;
    fail('invalid_cursor');
  }
};

const strictInteger = (raw, name, fallback, min, max) => {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(String(raw))) fail(`invalid_${name}`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`invalid_${name}`);
  return value;
};

const strictBoolean = (raw, name, fallback) => {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  fail(`invalid_${name}`);
};

const safeSegment = (raw) => {
  try {
    const decoded = decodeURIComponent(raw);
    if (!decoded || decoded.length > 160) fail('invalid_path_parameter');
    return decoded;
  } catch (error) {
    if (error?.status) throw error;
    fail('invalid_path_parameter');
  }
};

const safeRequestId = (request, factory) => {
  const incoming = request.headers.get('X-Request-ID');
  if (incoming && /^[A-Za-z0-9._:-]{8,120}$/.test(incoming)) return incoming;
  return factory();
};

const parseBody = async (request) => {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY) fail('request_too_large', 413);
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('invalid_json');
    return value;
  } catch (error) {
    if (error?.status) throw error;
    fail('invalid_json');
  }
};

const normalizeSort = (raw) => {
  const parts = String(raw || '-updatedAt').split(',').map((part) => part.trim()).filter(Boolean);
  if (!parts.length || parts.length > 2) fail('invalid_sort');
  const primary = parts[0];
  const primaryField = primary.replace(/^-/, '');
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(primaryField)) fail('invalid_sort');
  const descending = primary.startsWith('-');
  if (parts.length === 2) {
    const tie = parts[1];
    if (tie.replace(/^-/, '') !== 'id' || tie.startsWith('-') !== descending) fail('invalid_sort');
  } else if (primaryField !== 'id') {
    parts.push(`${descending ? '-' : ''}id`);
  }
  return {
    value: parts.join(','),
    primaryField,
    descending,
  };
};

const afterFilter = ({ primaryField, descending }, lastValue, lastId) => {
  const operator = descending ? '$lt' : '$gt';
  if (primaryField === 'id') return { id: { [operator]: lastId } };
  return {
    $or: [
      { [primaryField]: { [operator]: lastValue } },
      { $and: [{ [primaryField]: lastValue }, { id: { [operator]: lastId } }] },
    ],
  };
};

const makeDefaultAdapter = async (env) => {
  const ctx = await createRuntimeContext(env);
  return {
    registry: ctx.registry,
    manifest: (objectType = '') => getRegisteredManifest(ctx, objectType),
    list: async (type, options = {}) => {
      const result = await listRegisteredObjects(ctx, type, options);
      return {
        items: result.items,
        total: result.total,
        page: result.page,
        pageSize: result.page_size,
      };
    },
    exact: async (type, id) => ({
      registry_version: ctx.registry.version,
      object_type: type,
      record: await getRegisteredObjectExact(ctx, type, id),
    }),
    create: (type, key, values, options) => createRegisteredObject(ctx, type, key, values, options),
    delete: (type, id, key, expectedUpdatedAt, options) => deleteRegisteredObject(ctx, type, id, key, expectedUpdatedAt, options),
    update: (type, id, key, changes, expectedUpdatedAt, options) => updateRegisteredObject(ctx, type, id, key, changes, expectedUpdatedAt, options),
    receipt: (key, options) => getRegisteredOperationReceipt(ctx, key, options),
  };
};

const successEnvelope = (adapter, requestId, generatedAt, data) => ({
  api_version: 'v2',
  service_version: SERVICE_VERSION,
  registry_version: adapter.registry.version,
  request_id: requestId,
  generated_at: generatedAt,
  data,
});

const safeError = (cause, requestId) => {
  const raw = typeof cause?.message === 'string' ? cause.message : 'internal_error';
  const [code, detail] = raw.split(':', 2);
  const status = Number(cause?.status) || 500;
  return {
    status,
    value: {
      error: {
        code: /^[a-z0-9_]+$/.test(code) ? code : 'internal_error',
        message: /^[a-z0-9_]+$/.test(code) ? code.replace(/_/g, ' ') : 'internal error',
        http_status: status,
        retryable: cause?.retryable ?? [429, 502, 503, 504].includes(status),
        request_id: requestId,
        ...(detail && /^[A-Za-z0-9_.-]{1,120}$/.test(detail) ? { details: { value: detail } } : {}),
      },
    },
  };
};

async function listDataObjects(adapter, url) {
  const objectType = url.searchParams.get('object_type') ?? '';
  if (!objectType) fail('object_type_required');
  const pageSize = strictInteger(url.searchParams.get('page_size'), 'page_size', 20, 1, 50);
  const page = strictInteger(url.searchParams.get('page'), 'page', 1, 1, 10_000);
  const sort = normalizeSort(url.searchParams.get('sort') ?? '-updatedAt');
  const criteria = {
    object_type: objectType,
    query: url.searchParams.get('query') ?? '',
    status: url.searchParams.get('status') ?? '',
    project_id: url.searchParams.get('project_id') ?? '',
    relation_name: url.searchParams.get('relation_name') ?? '',
    relation_id: url.searchParams.get('relation_id') ?? '',
    filters_json: url.searchParams.get('filters_json') ?? '',
    sort: sort.value,
    page,
    page_size: pageSize,
  };
  const contextHash = await sha256(criteria);
  const cursorRaw = url.searchParams.get('cursor');
  if (cursorRaw && page !== 1) fail('cursor_with_page_not_allowed');
  let cursor = null;
  let filterOverride;
  if (cursorRaw) {
    cursor = base64UrlDecode(cursorRaw);
    if (cursor.version !== 1 || cursor.context !== contextHash || cursor.object_type !== objectType || cursor.sort !== sort.value) {
      fail('cursor_context_mismatch');
    }
    if (!Number.isSafeInteger(cursor.last_id) || cursor.last_id <= 0 || cursor.last_value === undefined) fail('invalid_cursor');
    filterOverride = afterFilter(sort, cursor.last_value, cursor.last_id);
  }
  const result = await adapter.list(objectType, {
    query: criteria.query,
    status: criteria.status,
    projectId: criteria.project_id,
    relationName: criteria.relation_name,
    relationId: criteria.relation_id,
    filtersJson: criteria.filters_json,
    sort: sort.value,
    page,
    pageSize,
    filterOverride,
  });
  const hasMore = ((page - 1) * pageSize) + result.items.length < result.total;
  const last = result.items.at(-1);
  let nextCursor = null;
  if (page === 1 && hasMore && last) {
    const lastId = Number(last.id);
    const lastValue = last[sort.primaryField];
    if (!Number.isSafeInteger(lastId) || lastId <= 0 || lastValue === undefined || lastValue === null) fail('cursor_sort_value_missing', 409);
    nextCursor = base64UrlEncode({
      version: 1,
      context: contextHash,
      object_type: objectType,
      sort: sort.value,
      last_id: lastId,
      last_value: lastValue,
      total: cursor?.total ?? result.total,
    });
  }
  return {
    object_type: objectType,
    page,
    page_size: pageSize,
    total: cursor?.total ?? result.total,
    returned: result.items.length,
    has_more: hasMore,
    next_cursor: nextCursor,
    items: result.items,
  };
}

async function routeDataRequest(request, adapter, service, runtimeOptions) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === '/v2/data/manifest' && request.method === 'GET') {
    return adapter.manifest(url.searchParams.get('object_type') ?? '');
  }
  if (path === '/v2/data/objects' && request.method === 'GET') return listDataObjects(adapter, url);
  if (path === '/v2/data/objects' && request.method === 'POST') {
    const input = await parseBody(request);
    if (!input.values || typeof input.values !== 'object' || Array.isArray(input.values)) fail('invalid_values');
    return adapter.create(input.object_type, input.operation_key, input.values, runtimeOptions);
  }
  const operationMatch = path.match(/^\/v2\/data\/operations\/([^/]+)$/);
  if (operationMatch && request.method === 'GET') return adapter.receipt(safeSegment(operationMatch[1]), runtimeOptions);
  const exactMatch = path.match(/^\/v2\/data\/objects\/([^/]+)\/(\d+)$/);
  if (exactMatch && request.method === 'GET') return adapter.exact(safeSegment(exactMatch[1]), Number(exactMatch[2]));
  if (exactMatch && request.method === 'PATCH') {
    const input = await parseBody(request);
    if (!input.changes || typeof input.changes !== 'object' || Array.isArray(input.changes)) fail('invalid_changes');
    return adapter.update(safeSegment(exactMatch[1]), Number(exactMatch[2]), input.operation_key, input.changes, input.expected_updated_at, runtimeOptions);
  }
  if (exactMatch && request.method === 'DELETE') {
    const input = await parseBody(request);
    return adapter.delete(safeSegment(exactMatch[1]), Number(exactMatch[2]), input.operation_key, input.expected_updated_at, runtimeOptions);
  }
  if (path === '/v2/data/cockpit-overview' && request.method === 'GET') {
    return service.overview({ recentLimit: strictInteger(url.searchParams.get('recent_limit'), 'recent_limit', 8, 1, 10) });
  }
  const projectMatch = path.match(/^\/v2\/data\/projects\/([^/]+)\/detail$/);
  if (projectMatch && request.method === 'GET') {
    return service.projectDetail({
      project: safeSegment(projectMatch[1]),
      includeSoftwareEngineering: strictBoolean(url.searchParams.get('include_software_engineering'), 'include_software_engineering', true),
    });
  }
  const domainMatch = path.match(/^\/v2\/data\/domains\/([^/]+)\/workflow-status$/);
  if (domainMatch && request.method === 'GET') {
    return service.domainStatus({
      domain: safeSegment(domainMatch[1]),
      includeWorkflowHealth: strictBoolean(url.searchParams.get('include_workflow_health'), 'include_workflow_health', true),
    });
  }
  if (path === '/v2/data/central/overview' && request.method === 'GET') return service.centralOverview();
  const sectionMatch = path.match(/^\/v2\/data\/central\/sections\/([^/]+)$/);
  if (sectionMatch && request.method === 'GET') return service.centralSectionDetail({ section: safeSegment(sectionMatch[1]) });
  const centralProjectMatch = path.match(/^\/v2\/data\/central\/projects\/([^/]+)$/);
  if (centralProjectMatch && request.method === 'GET') return service.centralProjectDetail({ project: safeSegment(centralProjectMatch[1]) });
  const workItemMatch = path.match(/^\/v2\/data\/central\/work-items\/([^/]+)$/);
  if (workItemMatch && request.method === 'GET') return service.centralWorkItemDetail({ workItem: safeSegment(workItemMatch[1]) });
  if (path === '/v2/data/central/reference-rules' && request.method === 'GET') {
    return service.centralReferenceAndRules({
      section: url.searchParams.get('section') ?? '',
      reviewState: url.searchParams.get('review_state') ?? 'all',
    });
  }
  if (path.startsWith('/v2/data/')) fail('operation_not_allowed', 405);
  fail('not_found', 404);
}

export async function handleDataApi(request, env, {
  makeAdapter = makeDefaultAdapter,
  now = () => new Date(),
  requestIdFactory = () => crypto.randomUUID(),
  maxAggregateRows = 5_000,
  fault,
  leaseMs,
  ownerTokenFactory,
} = {}) {
  const requestId = safeRequestId(request, requestIdFactory);
  try {
    if (env.UNIFIED_API_READ_KEY && env.UNIFIED_API_READ_KEY === env.ACTION_API_KEY) fail('security_configuration_invalid', 500);
    const authorization = request.headers.get('Authorization');
    const actionAuthorized = authorization === `Bearer ${env.ACTION_API_KEY}`;
    const readAuthorized = Boolean(env.UNIFIED_API_READ_KEY) && authorization === `Bearer ${env.UNIFIED_API_READ_KEY}`;
    if (!actionAuthorized && !readAuthorized) fail('unauthorized', 401);
    if (readAuthorized && request.method !== 'GET') fail('insufficient_scope', 403);
    const adapter = await makeAdapter(env);
    const service = new UnifiedDataService(adapter, { maxAggregateRows, now });
    const data = await routeDataRequest(request, adapter, service, { requestId, now, fault, leaseMs, ownerTokenFactory });
    return {
      status: 200,
      value: successEnvelope(adapter, requestId, now().toISOString(), data),
    };
  } catch (cause) {
    return safeError(cause, requestId);
  }
}

export const DATA_API_INTERNALS = Object.freeze({
  base64UrlDecode,
  base64UrlEncode,
  normalizeSort,
});

export {
  safeError as unifiedSafeError,
  safeRequestId as unifiedSafeRequestId,
  successEnvelope as unifiedSuccessEnvelope,
};
