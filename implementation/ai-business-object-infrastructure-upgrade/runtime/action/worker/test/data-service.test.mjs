import assert from 'node:assert/strict';
import test from 'node:test';
import { UnifiedDataService } from '../src/data-service.mjs';

const ALL_TYPES = [
  'projects', 'objectives', 'tasks', 'decisions', 'risks', 'change_proposals', 'evidences', 'agents',
  'requirements', 'features', 'work_packages', 'work_package_tasks', 'tests', 'bugs', 'releases', 'governance_rules',
  'central_sections', 'central_projects', 'central_project_stages', 'central_work_items', 'central_milestones',
  'central_activity_logs', 'central_artifacts', 'central_reference_documents', 'central_global_rules',
];

function fixtures() {
  const data = Object.fromEntries(ALL_TYPES.map((type) => [type, []]));
  Object.assign(data, {
    projects: [{ id: 1, name: 'Project A', status: 'active', updatedAt: '2026-08-15T10:00:00.000Z' }],
    objectives: [{ id: 2, project_id: 1, status: 'active', updatedAt: '2026-08-15T09:00:00.000Z' }],
    tasks: [{ id: 3, project_id: 1, title: 'Task A', status: 'doing', updatedAt: '2026-08-15T08:00:00.000Z' }],
    decisions: [{ id: 4, project_id: 1, title: 'Decision A', status: 'accepted', updatedAt: '2026-08-15T07:00:00.000Z' }],
    risks: [{ id: 5, project_id: 1, level: 'high', status: 'open', updatedAt: '2026-08-15T06:00:00.000Z' }],
    change_proposals: [{ id: 6, project_id: 1, title: 'Proposal A', status: 'review', updatedAt: '2026-08-15T05:00:00.000Z' }],
    evidences: [{ id: 7, task_id: 3, description: 'Evidence A', created_time: '2026-08-15T04:00:00.000Z', updatedAt: '2026-08-15T04:00:00.000Z' }],
    agents: [{ id: 8, name: 'Agent A', status: 'active', updatedAt: '2026-08-15T03:00:00.000Z' }],
    requirements: [{ id: 10, project_id: 1, status: 'approved', updatedAt: '2026-08-15T03:00:00.000Z' }],
    features: [{ id: 11, project_id: 1, status: 'planned', updatedAt: '2026-08-15T03:00:00.000Z' }],
    work_packages: [{ id: 12, project_id: 1, status: 'active', updatedAt: '2026-08-15T03:00:00.000Z' }],
    tests: [{ id: 13, feature_id: 11, status: 'passed', updatedAt: '2026-08-15T03:00:00.000Z' }],
    work_package_tasks: [{ id: 14, work_package_id: 12, task_id: 3, status: 'active', updatedAt: '2026-08-15T03:00:00.000Z' }],
    bugs: [{ id: 15, project_id: 1, status: 'open', updatedAt: '2026-08-15T03:00:00.000Z' }],
    releases: [{ id: 16, project_id: 1, status: 'draft', updatedAt: '2026-08-15T03:00:00.000Z' }],
    governance_rules: [{ id: 17, status: 'active', updatedAt: '2026-08-15T03:00:00.000Z' }],
    central_sections: [{ id: 100, name: '中台开发与迭代', status: '进行中', updatedAt: '2026-08-15T10:00:00.000Z' }],
    central_projects: [{ id: 101, section_id: 100, name: '中台 V1', status: '进行中', updatedAt: '2026-08-15T10:00:00.000Z' }],
    central_project_stages: [{ id: 102, project_id: 101, sequence: 1, status: '进行中', updatedAt: '2026-08-15T10:00:00.000Z' }],
    central_work_items: [{ id: 103, section_id: 100, project_id: 101, current_stage_id: 102, name: '统一 API', status: '进行中', business_updated_at: '2026-08-15T10:00:00.000Z', updatedAt: '2026-08-15T10:00:00.000Z' }],
    central_milestones: [{ id: 104, work_item_id: 103, status: '已达成', achieved_date: '2026-08-15', updatedAt: '2026-08-15T10:00:00.000Z' }],
    central_activity_logs: [{ id: 105, work_item_id: 103, occurred_at: '2026-08-15T10:00:00.000Z', updatedAt: '2026-08-15T10:00:00.000Z' }],
    central_artifacts: [{ id: 106, work_item_id: 103, captured_at: '2026-08-15T10:00:00.000Z', updatedAt: '2026-08-15T10:00:00.000Z' }],
    central_reference_documents: [{ id: 107, section_id: 100, name: '接口规则', status: '待复查', review_due: true, recommended_review_date: '2026-08-15', last_verified_at: '2026-08-01', updatedAt: '2026-08-15T10:00:00.000Z' }],
    central_global_rules: [{ id: 108, section_id: 100, rule_code: 'R001', status: '有效', updatedAt: '2026-08-15T10:00:00.000Z' }],
  });
  return data;
}

function matches(row, filter) {
  if (!filter || !Object.keys(filter).length) return true;
  if (filter.$and) return filter.$and.every((part) => matches(row, part));
  if (filter.$or) return filter.$or.some((part) => matches(row, part));
  return Object.entries(filter).every(([field, value]) => row[field] === value);
}

function adapterFor(data) {
  const projectRelationTypes = new Set(['objectives', 'tasks', 'decisions', 'risks', 'change_proposals', 'requirements', 'features', 'work_packages', 'bugs', 'releases']);
  return {
    registry: {
      version: 'registry-semantic-test-v1',
      get(type) {
        if (!Object.hasOwn(data, type)) throw new Error('object_type_not_allowed');
        return { relations: projectRelationTypes.has(type) ? { project: { foreign_key: 'project_id' } } : {} };
      },
    },
    async list(type, { filterOverride, page = 1, pageSize = 50 }) {
      const filtered = data[type].filter((row) => matches(row, filterOverride));
      const start = (page - 1) * pageSize;
      return { items: filtered.slice(start, start + pageSize), total: filtered.length, page, pageSize };
    },
  };
}

test('all eight semantic reads are API-owned and return complete related facts', async () => {
  const service = new UnifiedDataService(adapterFor(fixtures()), { now: () => new Date('2026-08-16T00:00:00.000Z') });

  const overview = await service.overview({ recentLimit: 4 });
  assert.equal(overview.completeness.partial, false);
  assert.equal(overview.totals.tasks, 1);
  assert.equal(overview.projects[0].counts.tasks, 1);
  assert.equal(overview.attention.high_risks.length, 1);

  const project = await service.projectDetail({ project: 'Project A', includeSoftwareEngineering: true });
  assert.equal(project.completeness.partial, false);
  assert.equal(project.core.tasks[0].id, 3);
  assert.equal(project.core.evidences[0].task_id, 3);
  assert.equal(project.software_engineering.tests[0].feature_id, 11);
  assert.equal(project.software_engineering.work_package_tasks[0].work_package_id, 12);

  const domain = await service.domainStatus({ domain: 'core', includeWorkflowHealth: true });
  assert.equal(domain.objects.tasks.count, 1);
  assert.deepEqual(domain.objects.tasks.status_counts, { doing: 1 });
  assert.equal(domain.workflow_summary.exposed, false);

  const central = await service.centralOverview();
  assert.equal(central.completeness.partial, false);
  assert.equal(central.totals.work_items, 1);
  assert.equal(central.sections[0].counts.projects, 1);
  assert.equal(central.attention.review_due_documents.length, 1);

  const section = await service.centralSectionDetail({ section: '中台开发与迭代' });
  assert.equal(section.projects[0].id, 101);
  assert.equal(section.project_stages[0].project_id, 101);

  const centralProject = await service.centralProjectDetail({ project: '中台 V1' });
  assert.equal(centralProject.work_items[0].milestones[0].id, 104);
  assert.equal(centralProject.work_items[0].activity_logs[0].id, 105);
  assert.equal(centralProject.work_items[0].artifacts[0].id, 106);

  const workItem = await service.centralWorkItemDetail({ workItem: '统一 API' });
  assert.equal(workItem.section.id, 100);
  assert.equal(workItem.project.id, 101);
  assert.equal(workItem.current_stage.id, 102);
  assert.equal(workItem.milestones[0].work_item_id, 103);

  const reference = await service.centralReferenceAndRules({ section: '中台开发与迭代', reviewState: 'due' });
  assert.equal(reference.reference_documents[0].computed_review_due, true);
  assert.equal(reference.global_rules[0].rule_code, 'R001');
});

test('51 and 501+ semantic datasets never silently claim completeness', async () => {
  const data51 = fixtures();
  data51.tasks = Array.from({ length: 51 }, (_, index) => ({ id: 1_000 + index, project_id: 1, status: 'doing', updatedAt: '2026-08-15T08:00:00.000Z' }));
  const overview = await new UnifiedDataService(adapterFor(data51), { maxAggregateRows: 50 }).overview();
  assert.equal(overview.completeness.partial, true);
  assert.deepEqual(overview.completeness.truncated_resources, [{ object_type: 'tasks', total: 51, included: 50, reason: 'aggregate_limit' }]);
  assert.equal(overview.totals.tasks, 50);

  const data501 = fixtures();
  data501.central_activity_logs = Array.from({ length: 501 }, (_, index) => ({ id: 2_000 + index, work_item_id: 103, updatedAt: '2026-08-15T08:00:00.000Z' }));
  const central = await new UnifiedDataService(adapterFor(data501), { maxAggregateRows: 500 }).centralOverview();
  assert.equal(central.completeness.partial, true);
  assert.deepEqual(central.completeness.truncated_resources, [{ object_type: 'central_activity_logs', total: 501, included: 500, reason: 'aggregate_limit' }]);
  assert.equal(central.totals.activity_logs, 500);
});

test('unknown or ambiguous semantic lookups fail instead of returning success-looking empties', async () => {
  const service = new UnifiedDataService(adapterFor(fixtures()));
  await assert.rejects(() => service.projectDetail({ project: 'Missing' }), /project_not_found_or_ambiguous/);
  await assert.rejects(() => service.domainStatus({ domain: 'system' }), /domain_not_allowed/);
  await assert.rejects(() => service.centralReferenceAndRules({ reviewState: 'invented' }), /invalid_review_state/);
});
