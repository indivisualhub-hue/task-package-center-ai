import { handleV2, resolveRegistryEnvironment, v2OpenApi } from './v2.mjs';
import { handleDataApi } from './data-api.mjs';
import { handleUiApi } from './ui-api.mjs';
import { SERVICE_VERSION } from './version.mjs';

const json = (status, value, extraHeaders = {}) => new Response(JSON.stringify(value), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
});

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/healthz') return json(200, {
        ok: true,
        version: SERVICE_VERSION,
        mode: 'shared_registry_business_object_rw',
        environment: resolveRegistryEnvironment(env),
        registry_source: 'zt_ai_business_object_registry_v01',
        delete: true,
        system_admin: false,
      });
      if (request.method === 'GET' && url.pathname === '/openapi.json') return json(200, v2OpenApi(url.origin));
      if (url.pathname.startsWith('/v2/data/')) {
        const result = await handleDataApi(request, env);
        return json(result.status, result.value);
      }
      if (url.pathname.startsWith('/v2/ui/')) {
        const result = await handleUiApi(request, env);
        return json(result.status, result.value, result.headers);
      }
      if (request.headers.get('Authorization') !== `Bearer ${env.ACTION_API_KEY}`) return json(401, { error: 'unauthorized' });
      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(request.method)) return json(405, { error: 'operation_not_allowed' });
      if (url.pathname.startsWith('/v2/')) {
        const result = await handleV2(request, env);
        return json(result.status, result.value);
      }
      return json(404, { error: 'not_found' });
    } catch (cause) {
      return json(Number(cause?.status) || 500, { error: cause?.message ?? 'internal_error' });
    }
  },
};
