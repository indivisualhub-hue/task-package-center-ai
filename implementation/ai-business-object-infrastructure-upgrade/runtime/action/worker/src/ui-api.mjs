import {
  unifiedSafeError,
  unifiedSafeRequestId,
  unifiedSuccessEnvelope,
} from './data-api.mjs';
import { createRuntimeContext, getRegisteredObjectExact, readRegisteredUiSource } from './v2.mjs';
import { UnifiedUiService } from './ui-service.mjs';

const fail = (code, status = 400) => {
  throw Object.assign(new Error(code), { status });
};

const makeDefaultAdapter = async (env) => {
  const ctx = await createRuntimeContext(env);
  return {
    registry: ctx.registry,
    readPageSource: (config) => readRegisteredUiSource(ctx, config),
    exact: (objectType, recordId) => getRegisteredObjectExact(ctx, objectType, recordId),
  };
};

const decodePageKey = (raw) => {
  try {
    const value = decodeURIComponent(raw);
    if (!/^[a-z][a-z0-9_]{2,80}$/.test(value)) fail('invalid_page_key');
    return value;
  } catch (error) {
    if (error?.status) throw error;
    fail('invalid_page_key');
  }
};

const decodeObjectType = (raw) => {
  try {
    const value = decodeURIComponent(raw);
    if (!/^[a-z][a-z0-9_]{1,99}$/.test(value)) fail('invalid_object_type');
    return value;
  } catch (error) {
    if (error?.status) throw error;
    fail('invalid_object_type');
  }
};

async function routeUiRequest(request, service) {
  const path = new URL(request.url).pathname;
  if (path === '/v2/ui/pages' && request.method === 'GET') return service.pages();
  const match = path.match(/^\/v2\/ui\/pages\/([^/]+)$/);
  if (match && request.method === 'GET') return service.page(decodePageKey(match[1]));
  const placement = path.match(/^\/v2\/ui\/placements\/([^/]+)\/(\d+)$/);
  if (placement && request.method === 'GET') return service.placement({ objectType: decodeObjectType(placement[1]), recordId: Number(placement[2]) });
  if (path.startsWith('/v2/ui/')) fail('operation_not_allowed', 405);
  fail('not_found', 404);
}

export async function handleUiApi(request, env, {
  makeAdapter = makeDefaultAdapter,
  now = () => new Date(),
  requestIdFactory = () => crypto.randomUUID(),
} = {}) {
  const requestId = unifiedSafeRequestId(request, requestIdFactory);
  try {
    if (env.UNIFIED_API_READ_KEY && env.UNIFIED_API_READ_KEY === env.ACTION_API_KEY) fail('security_configuration_invalid', 500);
    const authorization = request.headers.get('Authorization');
    const actionAuthorized = authorization === `Bearer ${env.ACTION_API_KEY}`;
    const readAuthorized = Boolean(env.UNIFIED_API_READ_KEY) && authorization === `Bearer ${env.UNIFIED_API_READ_KEY}`;
    if (!actionAuthorized && !readAuthorized) fail('unauthorized', 401);
    if (readAuthorized && request.method !== 'GET') fail('insufficient_scope', 403);
    const adapter = await makeAdapter(env);
    const service = new UnifiedUiService(adapter);
    const data = await routeUiRequest(request, service);
    return {
      status: 200,
      value: unifiedSuccessEnvelope(adapter, requestId, now().toISOString(), data),
      headers: data.view_version ? { ETag: `"${data.view_version}"` } : {},
    };
  } catch (cause) {
    return unifiedSafeError(cause, requestId);
  }
}
