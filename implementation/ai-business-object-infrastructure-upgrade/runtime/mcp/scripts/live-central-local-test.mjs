import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UnifiedApiClient } from '../src/api-client.mjs';
import { ProjectOsService } from '../src/service.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const auditRoot = resolve(here, '..', '..');
const evidencePath = resolve(auditRoot, 'evidence', 'zt-v1-mcp-read-20260813', 'local-service-live-sanitized.json');
const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminKeychainService = 'com.indivisual.nocobase.staging.20260809';
const keychain = (service, account) => execFileSync(
  'security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8' },
).trim();

async function adminRequest(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Timezone': '+08:00', 'X-Locale': 'zh-CN', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  assert.equal(response.ok, true, `${path} status ${response.status}`);
  return payload;
}
const rows = (payload) => Array.isArray(payload?.data) ? payload.data : payload?.data?.rows ?? [];

const client = new UnifiedApiClient({
  baseUrl: process.env.UNIFIED_API_BASE_URL,
  apiKey: process.env.UNIFIED_API_READ_KEY,
});
await client.ready();
const service = new ProjectOsService(client);
const [overviewEnvelope, sectionEnvelope, projectEnvelope, workEnvelope, referencesEnvelope, legacyEnvelope] = await Promise.all([
  service.centralOverview(),
  service.centralSectionDetail({ section: '中台开发与迭代' }),
  service.centralProjectDetail({ project: '中台 V1' }),
  service.centralWorkItemDetail({ workItem: '工作事项生命周期设计与落地' }),
  service.centralReferenceAndRules({ section: '中台开发与迭代', reviewState: 'all' }),
  service.overview({ recentLimit: 4 }),
]);
const overview = overviewEnvelope.data;
const section = sectionEnvelope.data;
const project = projectEnvelope.data;
const work = workEnvelope.data;
const references = referencesEnvelope.data;
const legacy = legacyEnvelope.data;

const adminSignIn = await adminRequest('/api/auth:signIn', {
  method: 'POST',
  body: { account: keychain(adminKeychainService, 'admin_username'), password: keychain(adminKeychainService, 'admin_password') },
});
const adminToken = adminSignIn?.data?.token;
assert.ok(adminToken);
const collections = {
  sections: 'zt_v01_sections', projects: 'zt_v01_projects', project_stages: 'zt_v01_project_stages',
  work_items: 'zt_v01_work_items', milestones: 'zt_v01_milestones', activity_logs: 'zt_v01_activity_logs',
  artifacts: 'zt_v01_artifacts', reference_documents: 'zt_v01_reference_documents', global_rules: 'zt_v01_global_rules',
};
const adminCounts = {};
for (const [name, collection] of Object.entries(collections)) {
  adminCounts[name] = rows(await adminRequest(`/api/${collection}:list?pageSize=1000&fields=id`, { token: adminToken })).length;
}

assert.equal(overview.totals.sections, adminCounts.sections);
assert.equal(overview.totals.projects, adminCounts.projects);
assert.equal(overview.totals.project_stages, adminCounts.project_stages);
assert.equal(overview.totals.work_items, adminCounts.work_items);
assert.equal(overview.totals.milestones, adminCounts.milestones);
assert.equal(overview.totals.activity_logs, adminCounts.activity_logs);
assert.equal(overview.totals.artifacts, adminCounts.artifacts);
assert.equal(overview.totals.reference_documents, adminCounts.reference_documents);
assert.equal(overview.totals.global_rules, adminCounts.global_rules);
assert.equal(overview.totals.project_work_items, 4);
assert.equal(overview.totals.non_project_work_items, 1);
assert.equal(section.section.name, '中台开发与迭代');
assert.equal(project.project.name, '中台 V1');
assert.equal(Number(project.project.section_id), Number(section.section.id));
assert.equal(project.project_stages.length, 4);
assert.equal(project.work_items.length, 4);
assert.equal(work.work_item.name, '工作事项生命周期设计与落地');
assert.ok(work.milestones.length >= 2);
assert.ok(work.activity_logs.length >= 3);
assert.ok(work.artifacts.some((row) => row.name === '中台 V1 最小管理骨架完成报告'));
const r2 = work.artifacts.find((row) => row.name === 'R2 中台资料对象');
assert.equal(r2.storage_status, 'R2待接入');
assert.equal(r2.reference, null);
assert.equal(references.reference_documents.length, 3);
assert.equal(references.global_rules.length, 8);
assert.equal(references.reference_documents.every((row) => row.evidence_sources && row.event_triggers), true);
assert.ok(legacy.totals.projects >= 1);

await assert.rejects(() => service.centralProjectDetail({ project: '不存在的中台项目' }), /central_project_not_found_or_ambiguous/);
await assert.rejects(() => service.listCentralObjects({ objectType: 'users' }), /resource_not_allowed/);
await assert.rejects(() => service.listCentralObjects({ objectType: 'central_work_items', query: 'api_key:show' }), /sensitive_query_denied/);

const payloads = [overview, section, project, work, references];
const forbiddenKeys = ['createdBy', 'createdById', 'updatedBy', 'updatedById', 'email', 'password', 'secret'];
assert.equal(forbiddenKeys.some((key) => JSON.stringify(payloads).includes(`"${key}"`)), false);

const evidence = {
  capturedAt: new Date().toISOString(), result: 'PASS',
  source: { api_version: overviewEnvelope.api_version, service_version: overviewEnvelope.service_version, registry_version: overviewEnvelope.registry_version },
  adminCounts,
  mcpServiceCounts: overview.totals,
  section: { id: section.section.id, name: section.section.name, projectCount: section.projects.length, workItemCount: section.work_items.length, referenceCount: section.reference_documents.length, ruleCount: section.global_rules.length },
  project: { id: project.project.id, name: project.project.name, section_id: project.project.section_id, stageCount: project.project_stages.length, workItemCount: project.work_items.length },
  work: { id: work.work_item.id, name: work.work_item.name, status: work.work_item.status, milestoneCount: work.milestones.length, activityCount: work.activity_logs.length, artifactCount: work.artifacts.length },
  references: { documentCount: references.reference_documents.length, ruleCount: references.global_rules.length, dueCount: references.reference_documents.filter((row) => row.computed_review_due).length },
  legacyBaseline: { projects: legacy.totals.projects, tasks: legacy.totals.tasks },
  negative: { unknownProjectRejected: true, usersRejected: true, sensitiveQueryRejected: true, forbiddenFieldsAbsent: true },
  boundaries: { upstreamMethods: ['GET', 'POST auth:signIn'], collectionWrites: 0, schemaWrites: 0, productionWrites: 0, secretsRecorded: false },
};
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({ result: evidence.result, evidencePath, adminCounts, mcpServiceCounts: overview.totals, section: evidence.section, project: evidence.project, work: evidence.work, references: evidence.references, negative: evidence.negative, boundaries: evidence.boundaries }, null, 2));
