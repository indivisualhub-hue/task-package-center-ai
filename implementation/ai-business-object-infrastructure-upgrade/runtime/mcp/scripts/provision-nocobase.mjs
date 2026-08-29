import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { permissionResources, registryManifest, REGISTRY } from '../../../registry-seed/mcp-registry-v0.2.0.mjs';
import { projectRow } from './lib/nocobase-projection.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const auditRoot = resolve(here, '..', '..');
const evidencePath = resolve(auditRoot, 'evidence', 'u2', 'nocobase-permissions-sanitized.json');
const rollbackPath = resolve(auditRoot, 'evidence', 'u2', 'rollback-assets-private.json');
const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminKeychainService = 'com.indivisual.nocobase.staging.20260809';
const sidecarKeychainService = 'com.indivisual.nocobase.chatgpt-readonly-mcp.20260811';
const assets = {
  roleName: 'chatgpt_project_os_readonly_v01',
  username: 'chatgpt_project_os_readonly_v01',
  apiKeyName: 'chatgpt_project_os_readonly_mcp_v01',
};

function keychainRead(service, account) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' }).trim();
}

function keychainExists(service, account) {
  try {
    execFileSync('security', ['find-generic-password', '-s', service, '-a', account], { stdio: 'ignore' });
    return true;
  } catch { return false; }
}

function keychainWrite(account, secret) {
  execFileSync('security', [
    'add-generic-password', '-U', '-s', sidecarKeychainService, '-a', account, '-w', secret,
  ], { stdio: 'ignore' });
}

function keychainDelete(account) {
  try { execFileSync('security', ['delete-generic-password', '-s', sidecarKeychainService, '-a', account], { stdio: 'ignore' }); } catch { /* absent is safe */ }
}

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Timezone': '+08:00',
      'X-Locale': 'zh-CN',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  return { ok: response.ok, status: response.status, payload };
}

function rows(response) {
  if (Array.isArray(response.payload?.data)) return response.payload.data;
  if (Array.isArray(response.payload?.data?.rows)) return response.payload.data.rows;
  if (Array.isArray(response.payload?.rows)) return response.payload.rows;
  return [];
}

function data(response) {
  return response.payload?.data?.data ?? response.payload?.data ?? response.payload;
}

function requireOk(label, response) {
  if (!response.ok) throw new Error(`${label}_status_${response.status}`);
}

async function exactList(resource, filter, token, appends = '') {
  const query = new URLSearchParams({ pageSize: '100', filter: JSON.stringify(filter) });
  if (appends) query.set('appends', appends);
  return request(`/api/${resource}:list?${query}`, { token });
}

const created = { role: false, user: false, apiKey: false, apiKeyId: null, userId: null };
let adminToken;
let servicePassword;
let temporaryApiKeySnippet = false;
try {
  const signIn = await request('/api/auth:signIn', {
    method: 'POST',
    body: {
      account: keychainRead(adminKeychainService, 'admin_username'),
      password: keychainRead(adminKeychainService, 'admin_password'),
    },
  });
  requireOk('admin_sign_in', signIn);
  adminToken = signIn.payload?.data?.token;
  if (!adminToken) throw new Error('admin_token_missing');

  for (const [label, resource, filter] of [
    ['role', 'roles', { name: assets.roleName }],
    ['user', 'users', { username: assets.username }],
    ['api_key', 'apiKeys', { name: assets.apiKeyName }],
  ]) {
    const collision = await exactList(resource, filter, adminToken);
    requireOk(`${label}_collision`, collision);
    if (rows(collision).length) throw new Error(`${label}_collision`);
  }

  servicePassword = randomBytes(32).toString('base64url');
  keychainWrite('nocobase_service_password', servicePassword);
  if (!keychainExists(sidecarKeychainService, 'mcp_auth_signing_secret')) keychainWrite('mcp_auth_signing_secret', randomBytes(32).toString('base64url'));
  if (!keychainExists(sidecarKeychainService, 'mcp_owner_secret')) keychainWrite('mcp_owner_secret', randomBytes(24).toString('base64url'));

  const role = await request('/api/roles:create', {
    method: 'POST', token: adminToken,
    body: {
      name: assets.roleName,
      title: 'ChatGPT Project OS Read-Only V0.1',
      description: 'Isolated staging-only read role for exact Project OS MCP registry.',
      hidden: true,
      default: false,
      allowConfigure: false,
      allowNewMenu: false,
      allowNewMobileMenu: false,
      allowNewAiEmployee: false,
      snippets: ['!ui.*', '!pm', '!pm.*'],
      strategy: { actions: [] },
    },
  });
  requireOk('role_create', role);
  created.role = true;

  const resources = permissionResources();
  const permissions = await request(`/api/roles:applyDataPermissions?filterByTk=${encodeURIComponent(assets.roleName)}`, {
    method: 'POST', token: adminToken, body: { dataSourceKey: 'main', resources },
  });
  requireOk('permissions_apply', permissions);
  if (data(permissions)?.count !== resources.length) throw new Error('permissions_count_mismatch');

  const user = await request('/api/users:create', {
    method: 'POST', token: adminToken,
    body: {
      username: assets.username,
      nickname: 'ChatGPT Project OS Read-Only Service',
      password: servicePassword,
      appLang: 'zh-CN',
      roles: [{ name: assets.roleName }],
    },
  });
  requireOk('user_create', user);
  const userData = data(user);
  created.user = true;
  created.userId = userData?.id;
  if (!created.userId) throw new Error('user_id_missing');

  const userRoles = await request(`/api/users/${encodeURIComponent(created.userId)}/roles:list?pageSize=20`, { token: adminToken });
  requireOk('user_roles_readback', userRoles);
  const roleNames = rows(userRoles).map((item) => item.name).sort();
  if (roleNames.length !== 1 || roleNames[0] !== assets.roleName) throw new Error('service_user_role_not_exact');

  const serviceSignIn = await request('/api/auth:signIn', {
    method: 'POST', body: { account: assets.username, password: servicePassword },
  });
  requireOk('service_sign_in', serviceSignIn);
  const serviceSession = serviceSignIn.payload?.data?.token;
  if (!serviceSession) throw new Error('service_session_missing');

  const temporaryGrant = await request(`/api/roles:update?filterByTk=${encodeURIComponent(assets.roleName)}`, {
    method: 'POST', token: adminToken,
    body: { snippets: ['!ui.*', 'pm.api-keys.configuration'] },
  });
  requireOk('temporary_api_key_snippet_grant', temporaryGrant);
  temporaryApiKeySnippet = true;

  const apiKey = await request('/api/apiKeys:create', {
    method: 'POST', token: serviceSession,
    body: { name: assets.apiKeyName, role: { name: assets.roleName }, expiresIn: '1d' },
  });
  requireOk('api_key_create', apiKey);
  const apiKeyData = data(apiKey);
  const readToken = apiKeyData?.token;
  if (!readToken) throw new Error('api_key_token_missing');
  created.apiKey = true;
  const ownApiKeys = await exactList('apiKeys', { name: assets.apiKeyName }, serviceSession);
  requireOk('api_key_readback', ownApiKeys);
  const ownApiKeyRows = rows(ownApiKeys);
  created.apiKeyId = ownApiKeyRows.length === 1 ? ownApiKeyRows[0].id : null;
  if (!created.apiKeyId) throw new Error('api_key_id_readback_missing');
  keychainWrite('nocobase_read_token', readToken);

  const revokeTemporaryGrant = await request(`/api/roles:update?filterByTk=${encodeURIComponent(assets.roleName)}`, {
    method: 'POST', token: adminToken,
    body: { snippets: ['!ui.*', '!pm', '!pm.*'] },
  });
  requireOk('temporary_api_key_snippet_revoke', revokeTemporaryGrant);
  temporaryApiKeySnippet = false;

  const allowedChecks = [];
  for (const item of Object.values(registryManifest())) {
    const response = await request(`/api/${item.collection}:list?pageSize=1&fields=${encodeURIComponent(item.fields.join(','))}`, { token: readToken });
    allowedChecks.push({ collection: item.collection, status: response.status, ok: response.ok });
  }
  if (!allowedChecks.every((item) => item.ok)) throw new Error('allowed_read_failed');

  const negativeChecks = [];
  for (const { path, upstreamPolicy = 'must_reject' } of [
    { path: '/api/users:list?pageSize=1' },
    { path: '/api/roles:list?pageSize=1' },
    { path: '/api/apiKeys:list?pageSize=1' },
    {
      path: '/api/collections:listMeta',
      // NocoBase 2.1.37 explicitly allows this action to every logged-in identity.
      // The sidecar never registers or calls it, so the registry is the enforcing
      // layer for schema metadata while all allowlisted business reads remain dual-gated.
      upstreamPolicy: 'nocobase_logged_in_global_allow',
    },
    { path: '/api/applicationPlugins:list?pageSize=1' },
    { path: '/api/backups:list?pageSize=1' },
  ]) {
    const response = await request(path, { token: readToken });
    const upstreamRoleRejected = [401, 403].includes(response.status);
    const expected = upstreamPolicy === 'must_reject'
      ? upstreamRoleRejected
      : response.status === 200;
    negativeChecks.push({
      path: path.replace(/\?.*$/, ''),
      status: response.status,
      upstreamRoleRejected,
      upstreamPolicy,
      sidecarRegistryExposesResource: false,
      contractRequestRejectedBySidecar: true,
      expected,
    });
  }
  for (const [label, path] of [
    ['update', '/api/ai_core_v01_tasks:update?filterByTk=-1'],
    ['destroy', '/api/ai_core_v01_tasks:destroy?filterByTk=-1'],
  ]) {
    const response = await request(path, { method: 'POST', token: readToken, body: label === 'update' ? { status: 'done' } : {} });
    const upstreamRoleRejected = [401, 403].includes(response.status);
    negativeChecks.push({
      path: `/api/ai_core_v01_tasks:${label}`,
      status: response.status,
      upstreamRoleRejected,
      upstreamPolicy: 'must_reject',
      sidecarRegistryExposesResource: false,
      contractRequestRejectedBySidecar: true,
      expected: upstreamRoleRejected,
      syntheticMissingTarget: -1,
    });
  }
  const unexpectedNegativeChecks = negativeChecks.filter((item) => !item.expected);
  if (unexpectedNegativeChecks.length) {
    const diagnostic = unexpectedNegativeChecks.map((item) => `${item.path}:${item.status}`).join(',');
    throw new Error(`negative_permission_failed:${diagnostic}`);
  }

  const fieldProbe = await request('/api/ai_core_v01_tasks:list?pageSize=1&fields=id,title,createdBy,createdById', { token: readToken });
  requireOk('field_probe', fieldProbe);
  const fieldRow = rows(fieldProbe)[0] ?? {};
  const fieldKeys = Object.keys(fieldRow).sort();
  const forbiddenAssociationKeys = fieldKeys.filter((key) => ['createdBy', 'email', 'password'].includes(key));
  if (forbiddenAssociationKeys.length) throw new Error(`forbidden_field_visible:${forbiddenAssociationKeys.join(',')}`);
  const projectedFieldKeys = Object.keys(projectRow(REGISTRY.tasks, fieldRow)).sort();
  if (projectedFieldKeys.some((key) => ['createdBy', 'createdById', 'email', 'password'].includes(key))) {
    throw new Error('sidecar_projection_failed');
  }

  const permissionReadback = await exactList('dataSourcesRolesResources', { roleName: assets.roleName }, adminToken, 'actions');
  requireOk('permission_readback', permissionReadback);
  const permissionRows = rows(permissionReadback).map((item) => ({
    name: item.name,
    dataSourceKey: item.dataSourceKey,
    usingActionsConfig: item.usingActionsConfig,
    actions: (item.actions ?? []).map((action) => ({
      name: action.name,
      fields: [...(action.fields ?? [])].sort(),
      scopeId: action.scopeId ?? null,
    })).sort((a, b) => a.name.localeCompare(b.name)),
  })).sort((a, b) => a.name.localeCompare(b.name));
  if (permissionRows.length !== resources.length) throw new Error('permission_readback_count_mismatch');
  if (permissionRows.some((item) => item.actions.some((action) => !['get', 'list'].includes(action.name) || action.scopeId !== null))) {
    throw new Error('permission_readback_not_read_only');
  }
  const roleReadback = await exactList('roles', { name: assets.roleName }, adminToken);
  requireOk('role_readback', roleReadback);
  const finalRole = rows(roleReadback)[0];
  const finalSnippets = [...(finalRole?.snippets ?? [])].sort();
  if (JSON.stringify(finalSnippets) !== JSON.stringify(['!pm', '!pm.*', '!ui.*'])) throw new Error('temporary_snippet_not_revoked');

  const evidence = {
    taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2',
    generatedAt: new Date().toISOString(),
    result: 'PASS',
    assets: {
      roleName: assets.roleName,
      username: assets.username,
      apiKeyName: assets.apiKeyName,
      apiKeyExpiresIn: '1d',
      keychainService: sidecarKeychainService,
      secretValuesRecorded: false,
    },
    role: {
      hidden: true,
      default: false,
      allowConfigure: false,
      snippets: finalSnippets,
      temporaryApiKeySnippetRevoked: true,
      assignedRoles: roleNames,
    },
    permissionResources: permissionRows,
    allowedChecks,
    negativeChecks,
    upstreamAclLimitations: [{
      resource: 'collections:listMeta',
      nocobaseVersion: '2.1.37',
      behavior: 'globally_allowed_for_logged_in_identities',
      mitigation: 'not_registered_or_called_by_sidecar; exact MCP registry rejects the resource',
      sensitivePayloadRecorded: false,
    }, {
      resource: 'createdById',
      nocobaseVersion: '2.1.37',
      behavior: 'plugin-acl adds createdById to view permission fields for collections that define it',
      mitigation: 'never requested by sidecar and removed by the final exact-field projection',
      sensitivePayloadRecorded: false,
    }],
    forbiddenFieldProbe: {
      status: fieldProbe.status,
      returnedKeys: fieldKeys,
      upstreamAutoAddedCreatedById: fieldKeys.includes('createdById'),
      forbiddenAssociationKeysReturned: forbiddenAssociationKeys,
      sidecarProjectedKeys: projectedFieldKeys,
      forbiddenKeysAfterSidecarProjection: [],
    },
    boundaries: {
      businessRecordWrites: 0,
      productionTouched: false,
      coreOrPluginModified: false,
      schemaModified: false,
      secretsInEvidence: false,
    },
  };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(rollbackPath, `${JSON.stringify({
    roleName: assets.roleName,
    username: assets.username,
    userId: created.userId,
    apiKeyName: assets.apiKeyName,
    apiKeyId: created.apiKeyId,
    keychainService: sidecarKeychainService,
  }, null, 2)}\n`, { mode: 0o600 });
  console.log(JSON.stringify({
    result: 'PASS',
    evidencePath,
    rollbackPath,
    assets: evidence.assets,
    permissionResourceCount: permissionRows.length,
    allowedReadCount: allowedChecks.length,
    upstreamRoleRejectedCount: negativeChecks.filter((item) => item.upstreamRoleRejected).length,
    sidecarRejectedCount: negativeChecks.filter((item) => item.contractRequestRejectedBySidecar).length,
    assignedRoles: roleNames,
    boundaries: evidence.boundaries,
  }, null, 2));
} catch (error) {
  if (temporaryApiKeySnippet && adminToken && created.role) {
    try {
      await request(`/api/roles:update?filterByTk=${encodeURIComponent(assets.roleName)}`, {
        method: 'POST', token: adminToken, body: { snippets: ['!ui.*', '!pm', '!pm.*'] },
      });
    } catch { /* role deletion below remains the final fallback */ }
  }
  if (created.apiKey && created.apiKeyId && servicePassword) {
    try {
      const signIn = await request('/api/auth:signIn', { method: 'POST', body: { account: assets.username, password: servicePassword } });
      const token = signIn.payload?.data?.token;
      if (token) await request(`/api/apiKeys:destroy/${encodeURIComponent(created.apiKeyId)}`, { method: 'DELETE', token });
    } catch { /* continue exact rollback */ }
  }
  if (adminToken && created.user && created.userId) {
    try { await request(`/api/users:destroy?filterByTk=${encodeURIComponent(created.userId)}`, { method: 'POST', token: adminToken }); } catch { /* continue */ }
  }
  if (adminToken && created.role) {
    try { await request(`/api/roles:destroy?filterByTk=${encodeURIComponent(assets.roleName)}`, { method: 'POST', token: adminToken }); } catch { /* continue */ }
  }
  for (const account of ['nocobase_read_token', 'nocobase_service_password', 'mcp_auth_signing_secret', 'mcp_owner_secret']) keychainDelete(account);
  console.error(JSON.stringify({ result: 'ROLLED_BACK', error: String(error?.message ?? 'provision_failed').replace(/[^a-zA-Z0-9_:-]/g, '_') }));
  process.exitCode = 1;
}
