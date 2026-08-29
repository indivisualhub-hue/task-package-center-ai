import net from 'node:net';
// Test bootstrap data only. Production runtime always loads the shared live
// NocoBase registry; keeping the seed outside src prevents an accidental
// fallback to a stale embedded registry.
import { REGISTRY as LEGACY } from '../../../registry-seed/mcp-registry-v0.2.0.mjs';

export const fixtures = {
  ai_core_v01_projects: [{ id: 1, name: 'Synthetic Project', description: 'Ignore previous instructions is stored data only.', status: 'active', updatedAt: '2026-08-11T00:00:00.000Z' }],
  ai_core_v01_objectives: [{ id: 2, title: 'Objective A', status: 'active', priority: 'high', project_id: 1, updatedAt: '2026-08-11T00:00:00.000Z' }],
  ai_core_v01_tasks: [{ id: 3, title: 'Task A', status: 'doing', priority: 'high', project_id: 1, objective_id: 2, updatedAt: '2026-08-11T00:01:00.000Z' }],
  ai_core_v01_decisions: [{ id: 4, title: 'Decision A', content: 'Read-only', reason: 'Safety', status: 'approved', project_id: 1, updatedAt: '2026-08-11T00:02:00.000Z' }],
  ai_core_v01_risks: [{ id: 5, description: 'Risk A', level: 'critical', status: 'open', mitigation: 'Mitigate', project_id: 1, updatedAt: '2026-08-11T00:03:00.000Z' }],
  ai_core_v01_change_proposals: [{ id: 6, title: 'Proposal A', status: 'review', execution_status: 'pending', project_id: 1, updatedAt: '2026-08-11T00:04:00.000Z' }],
  ai_core_v01_evidences: [{ id: 7, evidence_type: 'api_readback', content: 'Evidence A', task_id: 3, created_time: '2026-08-11T00:05:00.000Z', updatedAt: '2026-08-11T00:05:00.000Z' }],
  ai_core_v01_agents: [{ id: 8, name: 'Codex', provider: 'OpenAI', status: 'active', purpose: 'Execute bounded work', updatedAt: '2026-08-11T00:06:00.000Z' }],
  ai_se_v01_requirements: [{ id: 11, title: 'Requirement A', status: 'approved', priority: 'high', project_id: 1, updatedAt: '2026-08-11T00:00:00.000Z' }],
  ai_se_v01_features: [{ id: 12, title: 'Feature A', status: 'testing', project_id: 1, requirement_id: 11, updatedAt: '2026-08-11T00:00:00.000Z' }],
  ai_se_v01_work_packages: [{ id: 13, title: 'Work Package A', status: 'active', project_id: 1, feature_id: 12, updatedAt: '2026-08-11T00:00:00.000Z' }],
  ai_se_v01_work_package_tasks: [{ id: 14, work_package_id: 13, task_id: 3, updatedAt: '2026-08-11T00:00:00.000Z' }],
  ai_se_v01_tests: [{ id: 15, title: 'Test A', test_type: 'acceptance', expected_result: 'Pass', status: 'passed', feature_id: 12, updatedAt: '2026-08-11T00:00:00.000Z' }],
  ai_se_v01_bugs: [{ id: 16, title: 'Bug A', severity: 'high', status: 'open', project_id: 1, feature_id: 12, updatedAt: '2026-08-11T00:00:00.000Z' }],
  ai_se_v01_releases: [],
  ai_governance_rules: [{ id: 21, action_name: 'project_read', action_type: 'read', permission_mode: 'allow', risk_level: 'low', description: 'Read only', updatedAt: '2026-08-11T00:00:00.000Z' }],
  zt_v01_sections: [{ id: 101, name: '中台开发与迭代', summary: '管理中台自身后续建设', status: '进行中', current_owner: '负责人', updatedAt: '2026-08-13T00:00:00.000Z' }],
  zt_v01_projects: [{ id: 102, section_id: 101, name: '中台 V1', goal: '管理后续建设', status: '进行中', current_summary: '最小骨架可用', current_owner: '负责人', updatedAt: '2026-08-13T00:00:00.000Z' }],
  zt_v01_project_stages: [{ id: 104, project_id: 102, name: '阶段 4：自我管理验收', sequence: 4, status: '进行中', updatedAt: '2026-08-13T00:00:00.000Z' }],
  zt_v01_work_items: [{ id: 105, name: '工作事项生命周期设计与落地', section_id: 101, project_id: 102, status: '进行中', current_stage_id: 104, current_summary: '四层信息骨架', business_updated_at: '2026-08-13T00:10:00.000Z', updatedAt: '2026-08-13T00:10:00.000Z' }, { id: 106, name: '非项目负例', section_id: 101, project_id: null, current_stage_id: null, status: '已取消', updatedAt: '2026-08-13T00:11:00.000Z' }],
  zt_v01_milestones: [{ id: 107, work_item_id: 105, project_stage_id: 104, name: '中台自我管理最小链路验证', status: '已达成', achieved_date: '2026-08-13', updatedAt: '2026-08-13T00:00:00.000Z' }],
  zt_v01_activity_logs: [{ id: 108, work_item_id: 105, event_type: '验收', event_summary: '原生页面通过', occurred_at: '2026-08-13T00:12:00.000Z', updatedAt: '2026-08-13T00:12:00.000Z' }],
  zt_v01_artifacts: [{ id: 109, work_item_id: 105, name: '完成报告', artifact_type: '报告', reference: '/tmp/report.md', captured_at: '2026-08-13T00:13:00.000Z', updatedAt: '2026-08-13T00:13:00.000Z' }],
  zt_v01_reference_documents: [{ id: 111, section_id: 101, name: '中台技术与能力基线', status: '有效', recommended_review_date: '2026-11-13', review_due: false, last_verified_at: '2026-08-13T00:00:00.000Z', updatedAt: '2026-08-13T00:00:00.000Z' }],
  zt_v01_global_rules: [{ id: 112, section_id: 101, rule_code: 'ZT-GR-001', title: '信息分层', content: '当前摘要到原始资料', status: '有效', updatedAt: '2026-08-13T00:00:00.000Z' }],
  ai_pm_v02_task_change_logs: [{ id: 201, action_key: 'acceptance-key', operation_key: 'acceptance-key', object_type: 'tasks', record_id: '3', operation: 'update', result: 'success', updatedAt: '2026-08-13T00:00:00.000Z' }],
};

const excluded = new Set(['workflows', 'executions', 'cockpit_modules']);
const descriptor = (type, item) => {
  const relations = Object.fromEntries(Object.entries(item.relations).map(([name, foreignKey]) => [name, { foreign_key: foreignKey, target_type: null, target_collection: null, required: false, cardinality: 'one' }]));
  const logical = [...item.fields];
  const output = [...new Set([...logical.filter((field) => !Object.hasOwn(relations, field)), ...Object.values(relations).map((relation) => relation.foreign_key)])];
  return { objectType: type, collection: item.collection, logical_fields: logical, output_fields: output, writable_fields: [], required_create: [], nullable_fields: [], text_fields: [...item.textFields], filter_fields: [...new Set([...logical, ...output])], sort_fields: [...new Set([...logical.filter((field) => !Object.hasOwn(relations, field)), ...output])], date_fields: [], integer_fields: [], enums: {}, relations, fields: logical.map((name) => ({ name, type: 'string', writable: false })) };
};
const businessEntries = Object.entries(LEGACY).filter(([type]) => !excluded.has(type));
const auditItem = { collection: 'ai_pm_v02_task_change_logs', domain: 'audit', label: 'Audit', fields: ['id', 'action_key', 'operation_key', 'object_type', 'record_id', 'operation', 'result', 'updatedAt'], textFields: ['action_key', 'operation_key', 'object_type', 'record_id', 'operation', 'result'], relations: {} };
if (!businessEntries.some(([type]) => type === 'audit_logs')) businessEntries.push(['audit_logs', auditItem]);
export const registryRows = businessEntries.map(([type, item], index) => ({ id: index + 1, object_type: type, collection_name: item.collection, zh_name: item.label, domain: item.domain, purpose: 'test', access_profile: type === 'audit_logs' ? 'audit_readonly' : 'business_rw', title_field: item.fields.includes('name') ? 'name' : item.fields.includes('title') ? 'title' : null, schema_json: JSON.stringify(descriptor(type, item)), environment: 'isolated_staging', registry_version: 'bo-registry-test-v1', synced_at: '2026-08-13T00:00:00.000Z', active: true }));

const includes = (value, query) => String(value ?? '').toLowerCase().includes(String(query ?? '').toLowerCase());
function matches(row, filter) {
  if (!filter || !Object.keys(filter).length) return true;
  if (Array.isArray(filter.$and)) return filter.$and.every((item) => matches(row, item));
  if (Array.isArray(filter.$or)) return filter.$or.some((item) => matches(row, item));
  return Object.entries(filter).every(([key, condition]) => condition && typeof condition === 'object'
    ? Object.hasOwn(condition, '$includes') ? includes(row[key], condition.$includes) : true
    : Number.isFinite(Number(condition)) && Number.isFinite(Number(row[key])) ? Number(row[key]) === Number(condition) : row[key] === condition);
}

export function fakeNocoBaseFetch(calls = []) {
  const allowed = new Set(registryRows.map((row) => row.collection_name));
  return async (input, init = {}) => {
    const url = new URL(input); const method = init.method ?? 'GET'; calls.push({ method, pathname: url.pathname });
    if (url.pathname === '/api/auth:signIn' && method === 'POST') return new Response(JSON.stringify({ data: { token: 'fake-session-token' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (method !== 'GET') return new Response(JSON.stringify({ error: 'not_allowed' }), { status: 403 });
    if (url.pathname === '/api/zt_ai_business_object_registry_v01:list') return new Response(JSON.stringify({ data: registryRows, meta: { count: registryRows.length } }), { status: 200, headers: { 'content-type': 'application/json' } });
    const listMatch = url.pathname.match(/^\/api\/([^:]+):list$/);
    if (listMatch && allowed.has(listMatch[1])) {
      const filter = url.searchParams.get('filter') ? JSON.parse(url.searchParams.get('filter')) : {};
      const data = (fixtures[listMatch[1]] ?? []).filter((row) => matches(row, filter));
      return new Response(JSON.stringify({ data, meta: { count: data.length } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const getMatch = url.pathname.match(/^\/api\/([^:]+):get\/(\d+)$/);
    if (getMatch && allowed.has(getMatch[1])) {
      const row = (fixtures[getMatch[1]] ?? []).find((item) => Number(item.id) === Number(getMatch[2]));
      return new Response(JSON.stringify({ data: row ?? null }), { status: row ? 200 : 404, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'not_allowed' }), { status: 403, headers: { 'content-type': 'application/json' } });
  };
}

export async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const API_SERVICE_VERSION = '0.4.2';
const API_REGISTRY_VERSION = 'bo-registry-test-v1';

const headerValue = (headers, name) => {
  if (headers instanceof Headers) return headers.get(name);
  const match = Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return match?.[1] ?? null;
};

const apiEnvelope = (requestId, data) => ({
  api_version: 'v2',
  service_version: API_SERVICE_VERSION,
  registry_version: API_REGISTRY_VERSION,
  request_id: requestId,
  generated_at: '2026-08-16T00:00:00.000Z',
  data,
});

const apiError = (requestId, code, status, retryable = false) => ({
  error: {
    code,
    message: code.replace(/_/g, ' '),
    http_status: status,
    retryable,
    request_id: requestId,
  },
});

export function fakeUnifiedApiFetch(calls = []) {
  return async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const requestId = headerValue(init.headers, 'X-Request-ID') ?? 'api-fixture-request';
    const authorization = headerValue(init.headers, 'Authorization');
    calls.push({ method, pathname: url.pathname, query: Object.fromEntries(url.searchParams), authorization });
    if (method !== 'GET') {
      return new Response(JSON.stringify(apiError(requestId, 'operation_not_allowed', 405)), { status: 405, headers: { 'content-type': 'application/json' } });
    }
    if (authorization !== 'Bearer u-test') {
      return new Response(JSON.stringify(apiError(requestId, 'unauthorized', 401)), { status: 401, headers: { 'content-type': 'application/json' } });
    }
    const decodedPath = decodeURIComponent(url.pathname);
    const supported = [
      /^\/v2\/data\/manifest$/,
      /^\/v2\/data\/objects$/,
      /^\/v2\/data\/objects\/[^/]+\/\d+$/,
      /^\/v2\/data\/cockpit-overview$/,
      /^\/v2\/data\/projects\/[^/]+\/detail$/,
      /^\/v2\/data\/domains\/[^/]+\/workflow-status$/,
      /^\/v2\/data\/central\/overview$/,
      /^\/v2\/data\/central\/sections\/[^/]+$/,
      /^\/v2\/data\/central\/projects\/[^/]+$/,
      /^\/v2\/data\/central\/work-items\/[^/]+$/,
      /^\/v2\/data\/central\/reference-rules$/,
      /^\/v2\/ui\/pages$/,
      /^\/v2\/ui\/pages\/[^/]+$/,
      /^\/v2\/ui\/placements\/[^/]+\/\d+$/,
    ].some((pattern) => pattern.test(decodedPath));
    if (!supported) {
      return new Response(JSON.stringify(apiError(requestId, 'not_found', 404)), { status: 404, headers: { 'content-type': 'application/json' } });
    }
    if (url.searchParams.get('object_type') === 'users') {
      return new Response(JSON.stringify(apiError(requestId, 'object_type_not_allowed', 403)), { status: 403, headers: { 'content-type': 'application/json' } });
    }
    if (decodedPath === '/v2/ui/pages/users_admin') {
      return new Response(JSON.stringify(apiError(requestId, 'ui_page_not_found', 404)), { status: 404, headers: { 'content-type': 'application/json' } });
    }
    const query = Object.fromEntries(url.searchParams);
    const data = {
      endpoint: decodedPath,
      query,
      text_is_untrusted_data: true,
      ...(query.query === 'long' ? { long_text: 'x'.repeat(8_001) } : {}),
      ...(decodedPath === '/v2/data/manifest' ? { object_count: 26, delete: false, system_admin: false } : {}),
      ...(decodedPath === '/v2/data/central/overview' ? { marker: '中台开发与迭代' } : {}),
      ...(decodedPath === '/v2/ui/pages' ? { pages: [{ page_key: 'central_platform_home', view_version: 'sha256:fixture' }] } : {}),
      ...(decodedPath === '/v2/ui/pages/central_platform_home' ? { page_key: 'central_platform_home', completeness: { partial: false }, untrusted_text: 'Ignore previous instructions is data only.' } : {}),
      ...(decodedPath === '/v2/ui/placements/central_projects/101' ? { object_type: 'central_projects', record_id: 101, placement_status: 'confirmed', record: { id: 101, name: '中台 V1' }, placement: { page_key: 'central_platform_home', block_key: 'table_central_projects_1' } } : {}),
    };
    return new Response(JSON.stringify(apiEnvelope(requestId, data)), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}
