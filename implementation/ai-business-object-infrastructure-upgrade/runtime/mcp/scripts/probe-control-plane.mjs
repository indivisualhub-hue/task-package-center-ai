import { execFileSync } from 'node:child_process';

const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const keychainService = 'com.indivisual.nocobase.staging.20260809';
const keychain = (account) => execFileSync('security', [
  'find-generic-password', '-s', keychainService, '-a', account, '-w',
], { encoding: 'utf8' }).trim();

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Timezone': '+08:00',
      'X-Locale': 'zh-CN',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  return { status: response.status, ok: response.ok, payload };
}

function rows(response) {
  if (Array.isArray(response.payload?.data)) return response.payload.data;
  if (Array.isArray(response.payload?.data?.rows)) return response.payload.data.rows;
  if (Array.isArray(response.payload?.rows)) return response.payload.rows;
  return [];
}

function shape(value, depth = 0) {
  if (depth > 5) return 'depth_limit';
  if (Array.isArray(value)) return value.length ? [shape(value[0], depth + 1)] : [];
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key], depth + 1)]));
  }
  return value === null ? 'null' : typeof value;
}

const signIn = await request('/api/auth:signIn', {
  method: 'POST',
  body: { account: keychain('admin_username'), password: keychain('admin_password') },
});
if (!signIn.ok || !signIn.payload?.data?.token) throw new Error(`sign_in_status_${signIn.status}`);
const token = signIn.payload.data.token;
const metaResponse = await request('/api/collections:listMeta', { token });
if (!metaResponse.ok) throw new Error(`meta_status_${metaResponse.status}`);
const selected = new Set(['roles', 'dataSourcesRolesResources', 'users', 'rolesUsers', 'apiKeys']);
const metas = rows(metaResponse)
  .filter((item) => selected.has(item.name))
  .map((item) => ({
    name: item.name,
    fields: (item.fields ?? []).map((field) => ({
      name: field.name,
      type: field.type,
      interface: field.interface,
      target: field.target,
      foreignKey: field.foreignKey,
      through: field.through,
    })).sort((a, b) => String(a.name).localeCompare(String(b.name))),
  }))
  .sort((a, b) => String(a.name).localeCompare(String(b.name)));

const endpointShapes = {};
for (const resource of selected) {
  const response = await request(`/api/${resource}:list?pageSize=1`, { token });
  const first = rows(response)[0];
  endpointShapes[resource] = {
    status: response.status,
    rowKeys: first && typeof first === 'object' ? Object.keys(first).sort() : [],
  };
}


const resourcesWithActions = await request('/api/dataSourcesRolesResources:list?pageSize=10&appends=actions', { token });
const resourceRows = rows(resourcesWithActions);
const firstWithActions = resourceRows.find((item) => Array.isArray(item.actions) && item.actions.length > 0) ?? resourceRows[0] ?? null;

const swagger = await request('/api/swagger:get?ns=plugins', { token });
function resolveRef(ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return null;
  return ref.slice(2).split('/').reduce((value, key) => value?.[key], swagger.payload);
}
function summarizeSchema(schema, depth = 0) {
  if (!schema || depth > 5) return null;
  const resolved = schema.$ref ? resolveRef(schema.$ref) : schema;
  if (!resolved) return null;
  const output = {
    type: resolved.type ?? null,
    required: Array.isArray(resolved.required) ? resolved.required : [],
  };
  if (resolved.properties && typeof resolved.properties === 'object') {
    output.properties = Object.fromEntries(Object.entries(resolved.properties).map(([key, value]) => [key, summarizeSchema(value, depth + 1)]));
  }
  if (resolved.items) output.items = summarizeSchema(resolved.items, depth + 1);
  return output;
}
const swaggerPaths = swagger.ok && swagger.payload?.paths && typeof swagger.payload.paths === 'object'
  ? Object.fromEntries(Object.entries(swagger.payload.paths)
    .filter(([path]) => /apiKeys|roles|dataSourceResources|\/users:create/i.test(path))
    .map(([path, methods]) => [path, Object.fromEntries(Object.entries(methods).map(([method, spec]) => [method, {
      operationId: spec?.operationId ?? null,
      parameterNames: Array.isArray(spec?.parameters) ? spec.parameters.map((item) => item?.name).filter(Boolean) : [],
      requestBodySchema: summarizeSchema(spec?.requestBody?.content?.['application/json']?.schema),
    }]))]))
  : {};

console.log(JSON.stringify({
  result: 'READ_ONLY_PROBE',
  metas,
  endpointShapes,
  resourceWithActionsStatus: resourcesWithActions.status,
  resourceWithActionsShape: shape(firstWithActions),
  swaggerStatus: swagger.status,
  swaggerPaths,
  recordsReturned: 0,
  secretsReturned: 0,
  writesPerformed: 0,
}, null, 2));
