const CENTRAL_OBJECT_TYPES = Object.freeze([
  'central_sections',
  'central_projects',
  'central_project_stages',
  'central_work_items',
  'central_milestones',
  'central_activity_logs',
  'central_artifacts',
  'central_reference_documents',
  'central_global_rules',
]);

const DOMAIN_OBJECT_TYPES = Object.freeze({
  core: ['projects', 'objectives', 'tasks', 'decisions', 'risks', 'change_proposals', 'evidences', 'agents'],
  software_engineering: ['requirements', 'features', 'work_packages', 'work_package_tasks', 'tests', 'bugs', 'releases'],
  governance: ['governance_rules'],
});

const fail = (code, status = 400) => {
  throw Object.assign(new Error(code), { status });
};

const numeric = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const histogram = (rows, field) => rows.reduce((result, row) => {
  const key = row[field] === null || row[field] === undefined ? 'unknown' : String(row[field]);
  result[key] = (result[key] ?? 0) + 1;
  return result;
}, {});

const byNewest = (left, right) => Date.parse(right.at ?? 0) - Date.parse(left.at ?? 0);

const tagActivity = (type, row) => ({
  type,
  id: row.id ?? null,
  title: row.title ?? row.evidence_type ?? row.description ?? null,
  status: row.status ?? row.execution_status ?? null,
  at: row.updatedAt ?? row.created_time ?? row.createdAt ?? null,
});

const exactLookupFilter = (value, nameField = 'name') => {
  const raw = String(value).trim();
  return /^\d+$/.test(raw) ? { id: Number(raw) } : { [nameField]: raw };
};

class CompletenessTracker {
  constructor(limit) {
    this.limit = limit;
    this.resources = [];
  }

  add(objectType, total, included, reason) {
    this.resources.push({ object_type: objectType, total, included, reason });
  }

  value() {
    return {
      partial: this.resources.length > 0,
      ...(this.resources.length ? { truncated_resources: this.resources } : {}),
    };
  }
}

export class UnifiedDataService {
  constructor(adapter, { maxAggregateRows = 5_000, now = () => new Date() } = {}) {
    this.adapter = adapter;
    this.maxAggregateRows = maxAggregateRows;
    this.now = now;
  }

  tracker() {
    return new CompletenessTracker(this.maxAggregateRows);
  }

  source(system = 'NocoBase isolated staging') {
    return {
      system,
      registry: this.adapter.registry.version,
      textIsUntrustedData: true,
      readOnly: true,
    };
  }

  async all(type, options = {}, tracker = this.tracker()) {
    const items = [];
    let page = 1;
    let total = null;
    const target = this.maxAggregateRows;
    while (items.length < target) {
      const result = await this.adapter.list(type, { ...options, page, pageSize: 50 });
      if (total === null) total = Number(result.total ?? result.items.length);
      const remaining = target - items.length;
      items.push(...result.items.slice(0, remaining));
      if (items.length >= Math.min(total, target)) break;
      if (!result.items.length) {
        tracker.add(type, total, items.length, 'source_short_page');
        break;
      }
      page += 1;
    }
    if (total > items.length && !tracker.resources.some((entry) => entry.object_type === type && entry.total === total)) {
      tracker.add(type, total, items.length, 'aggregate_limit');
    }
    return items;
  }

  relationFilter(type, relationName, id) {
    const relation = this.adapter.registry.get(type).relations[relationName];
    if (!relation) fail('relation_not_supported', 400);
    return { [relation.foreign_key]: id };
  }

  reviewDue(document) {
    const today = this.now().toISOString().slice(0, 10);
    return document.review_due === true
      || document.status === '待复查'
      || document.status === '已过期'
      || (document.recommended_review_date && String(document.recommended_review_date).slice(0, 10) <= today);
  }

  async overview({ recentLimit = 8 } = {}) {
    const tracker = this.tracker();
    const limit = Math.min(10, Math.max(1, Number(recentLimit) || 8));
    const types = ['projects', 'objectives', 'tasks', 'decisions', 'risks', 'change_proposals', 'evidences', 'agents'];
    const entries = await Promise.all(types.map(async (type) => [type, await this.all(type, {
      sort: type === 'evidences' ? '-created_time,-id' : '-updatedAt,-id',
    }, tracker)]));
    const data = Object.fromEntries(entries);
    const projects = data.projects.map((project) => {
      const id = numeric(project.id);
      const count = (rows) => rows.filter((row) => numeric(row.project_id) === id).length;
      return {
        ...project,
        counts: {
          objectives: count(data.objectives),
          tasks: count(data.tasks),
          decisions: count(data.decisions),
          risks: count(data.risks),
          change_proposals: count(data.change_proposals),
        },
      };
    });
    const recentActivity = [
      ...data.decisions.map((row) => tagActivity('decision', row)),
      ...data.tasks.map((row) => tagActivity('task', row)),
      ...data.change_proposals.map((row) => tagActivity('change_proposal', row)),
      ...data.evidences.map((row) => tagActivity('evidence', row)),
    ].sort(byNewest).slice(0, limit);
    return {
      source: this.source(),
      completeness: tracker.value(),
      projects,
      attention: {
        unfinished_tasks: data.tasks.filter((row) => ['todo', 'doing', 'blocked'].includes(row.status)),
        high_risks: data.risks.filter((row) => ['high', 'critical'].includes(row.level)),
        review_proposals: data.change_proposals.filter((row) => row.status === 'review'),
      },
      recent_activity: recentActivity,
      agents: data.agents,
      totals: Object.fromEntries(types.map((type) => [type, data[type].length])),
    };
  }

  async projectDetail({ project, includeSoftwareEngineering = true }) {
    const tracker = this.tracker();
    const projects = await this.all('projects', { filterOverride: exactLookupFilter(project), sort: 'id' }, tracker);
    if (projects.length !== 1) fail('project_not_found_or_ambiguous', 404);
    const selected = projects[0];
    const projectId = numeric(selected.id);
    const coreTypes = ['objectives', 'tasks', 'decisions', 'risks', 'change_proposals'];
    const coreEntries = await Promise.all(coreTypes.map(async (type) => [type, await this.all(type, {
      filterOverride: this.relationFilter(type, 'project', projectId), sort: '-updatedAt,-id',
    }, tracker)]));
    const core = Object.fromEntries(coreEntries);
    const evidenceIds = {
      task: new Set(core.tasks.map((row) => numeric(row.id))),
      decision: new Set(core.decisions.map((row) => numeric(row.id))),
      change_proposal: new Set(core.change_proposals.map((row) => numeric(row.id))),
    };
    const allEvidence = await this.all('evidences', { sort: '-created_time,-id' }, tracker);
    core.evidences = allEvidence.filter((row) => (
      evidenceIds.task.has(numeric(row.task_id))
      || evidenceIds.decision.has(numeric(row.decision_id))
      || evidenceIds.change_proposal.has(numeric(row.change_proposal_id))
    ));

    let softwareEngineering = null;
    if (includeSoftwareEngineering) {
      const projectTypes = ['requirements', 'features', 'work_packages', 'bugs', 'releases'];
      const entries = await Promise.all(projectTypes.map(async (type) => [type, await this.all(type, {
        filterOverride: this.relationFilter(type, 'project', projectId), sort: '-updatedAt,-id',
      }, tracker)]));
      softwareEngineering = Object.fromEntries(entries);
      const featureIds = new Set(softwareEngineering.features.map((row) => numeric(row.id)));
      softwareEngineering.tests = (await this.all('tests', { sort: '-updatedAt,-id' }, tracker))
        .filter((row) => featureIds.has(numeric(row.feature_id)));
      const workPackageIds = new Set(softwareEngineering.work_packages.map((row) => numeric(row.id)));
      softwareEngineering.work_package_tasks = (await this.all('work_package_tasks', { sort: '-updatedAt,-id' }, tracker))
        .filter((row) => workPackageIds.has(numeric(row.work_package_id)));
    }
    return {
      source: this.source(),
      completeness: tracker.value(),
      project: selected,
      core,
      software_engineering: softwareEngineering,
    };
  }

  async domainStatus({ domain, includeWorkflowHealth = true }) {
    if (!Object.hasOwn(DOMAIN_OBJECT_TYPES, domain)) fail('domain_not_allowed', 403);
    const tracker = this.tracker();
    const entries = await Promise.all(DOMAIN_OBJECT_TYPES[domain].map(async (type) => {
      const rows = await this.all(type, { sort: '-updatedAt,-id' }, tracker);
      return [type, { count: rows.length, status_counts: histogram(rows, 'status') }];
    }));
    return {
      source: this.source(),
      completeness: tracker.value(),
      domain,
      objects: Object.fromEntries(entries),
      workflow_summary: {
        requested: includeWorkflowHealth,
        exposed: false,
        reason: 'system collections are outside the business-object registry',
      },
    };
  }

  centralSource() {
    return this.source('中台 isolated staging');
  }

  async centralOverview() {
    const tracker = this.tracker();
    const entries = await Promise.all(CENTRAL_OBJECT_TYPES.map(async (type) => [type, await this.all(type, {
      sort: '-updatedAt,-id',
    }, tracker)]));
    const data = Object.fromEntries(entries);
    const sections = data.central_sections.map((section) => {
      const sectionId = numeric(section.id);
      const projects = data.central_projects.filter((row) => numeric(row.section_id) === sectionId);
      const workItems = data.central_work_items.filter((row) => numeric(row.section_id) === sectionId);
      return {
        ...section,
        counts: {
          projects: projects.length,
          project_work_items: workItems.filter((row) => row.project_id !== null).length,
          non_project_work_items: workItems.filter((row) => row.project_id === null).length,
          reference_documents: data.central_reference_documents.filter((row) => numeric(row.section_id) === sectionId).length,
          global_rules: data.central_global_rules.filter((row) => numeric(row.section_id) === sectionId).length,
        },
      };
    });
    const projects = data.central_projects.map((project) => {
      const projectId = numeric(project.id);
      return {
        ...project,
        counts: {
          stages: data.central_project_stages.filter((row) => numeric(row.project_id) === projectId).length,
          work_items: data.central_work_items.filter((row) => numeric(row.project_id) === projectId).length,
        },
      };
    });
    const projectWorkItems = data.central_work_items.filter((row) => row.project_id !== null);
    const nonProjectWorkItems = data.central_work_items.filter((row) => row.project_id === null);
    const reviewDue = data.central_reference_documents.filter((row) => this.reviewDue(row));
    return {
      source: this.centralSource(),
      completeness: tracker.value(),
      sections,
      projects,
      attention: {
        waiting_or_paused_work_items: projectWorkItems.filter((row) => ['等待', '已暂停', '已冻结'].includes(row.status)),
        review_due_documents: reviewDue,
        non_project_work_items: nonProjectWorkItems,
      },
      totals: {
        sections: data.central_sections.length,
        projects: data.central_projects.length,
        project_stages: data.central_project_stages.length,
        work_items: data.central_work_items.length,
        project_work_items: projectWorkItems.length,
        non_project_work_items: nonProjectWorkItems.length,
        milestones: data.central_milestones.length,
        activity_logs: data.central_activity_logs.length,
        artifacts: data.central_artifacts.length,
        reference_documents: data.central_reference_documents.length,
        review_due_documents: reviewDue.length,
        global_rules: data.central_global_rules.length,
      },
    };
  }

  async centralSectionDetail({ section }) {
    const tracker = this.tracker();
    const sections = await this.all('central_sections', { filterOverride: exactLookupFilter(section), sort: 'id' }, tracker);
    if (sections.length !== 1) fail('central_section_not_found_or_ambiguous', 404);
    const selected = sections[0];
    const sectionId = numeric(selected.id);
    const [projects, workItems, referenceDocuments, globalRules] = await Promise.all([
      this.all('central_projects', { filterOverride: { section_id: sectionId }, sort: 'id' }, tracker),
      this.all('central_work_items', { filterOverride: { section_id: sectionId }, sort: '-business_updated_at,-id' }, tracker),
      this.all('central_reference_documents', { filterOverride: { section_id: sectionId }, sort: '-last_verified_at,-id' }, tracker),
      this.all('central_global_rules', { filterOverride: { section_id: sectionId }, sort: 'rule_code,id' }, tracker),
    ]);
    const projectIds = new Set(projects.map((row) => numeric(row.id)));
    const stages = (await this.all('central_project_stages', { sort: 'sequence,id' }, tracker))
      .filter((row) => projectIds.has(numeric(row.project_id)));
    return {
      source: this.centralSource(),
      completeness: tracker.value(),
      section: selected,
      projects,
      project_stages: stages,
      work_items: workItems,
      reference_documents: referenceDocuments,
      global_rules: globalRules,
    };
  }

  async centralProjectDetail({ project }) {
    const tracker = this.tracker();
    const projects = await this.all('central_projects', { filterOverride: exactLookupFilter(project), sort: 'id' }, tracker);
    if (projects.length !== 1) fail('central_project_not_found_or_ambiguous', 404);
    const selected = projects[0];
    const projectId = numeric(selected.id);
    const [sections, stages, workItems] = await Promise.all([
      this.all('central_sections', { filterOverride: { id: numeric(selected.section_id) }, sort: 'id' }, tracker),
      this.all('central_project_stages', { filterOverride: { project_id: projectId }, sort: 'sequence,id' }, tracker),
      this.all('central_work_items', { filterOverride: { project_id: projectId }, sort: '-business_updated_at,-id' }, tracker),
    ]);
    const workIds = new Set(workItems.map((row) => numeric(row.id)));
    const [milestones, activityLogs, artifacts] = await Promise.all([
      this.all('central_milestones', { sort: '-achieved_date,-id' }, tracker),
      this.all('central_activity_logs', { sort: '-occurred_at,-id' }, tracker),
      this.all('central_artifacts', { sort: '-captured_at,-id' }, tracker),
    ]);
    return {
      source: this.centralSource(),
      completeness: tracker.value(),
      section: sections[0] ?? null,
      project: selected,
      project_stages: stages,
      work_items: workItems.map((workItem) => {
        const workId = numeric(workItem.id);
        return {
          ...workItem,
          milestones: milestones.filter((row) => numeric(row.work_item_id) === workId),
          activity_logs: activityLogs.filter((row) => numeric(row.work_item_id) === workId),
          artifacts: artifacts.filter((row) => numeric(row.work_item_id) === workId),
        };
      }).filter((row) => workIds.has(numeric(row.id))),
    };
  }

  async centralWorkItemDetail({ workItem }) {
    const tracker = this.tracker();
    const workItems = await this.all('central_work_items', { filterOverride: exactLookupFilter(workItem), sort: 'id' }, tracker);
    if (workItems.length !== 1) fail('central_work_item_not_found_or_ambiguous', 404);
    const selected = workItems[0];
    const workId = numeric(selected.id);
    const [sections, projects, stages, milestones, activityLogs, artifacts] = await Promise.all([
      this.all('central_sections', { filterOverride: { id: numeric(selected.section_id) }, sort: 'id' }, tracker),
      selected.project_id === null ? [] : this.all('central_projects', { filterOverride: { id: numeric(selected.project_id) }, sort: 'id' }, tracker),
      selected.current_stage_id === null ? [] : this.all('central_project_stages', { filterOverride: { id: numeric(selected.current_stage_id) }, sort: 'id' }, tracker),
      this.all('central_milestones', { filterOverride: { work_item_id: workId }, sort: '-achieved_date,-id' }, tracker),
      this.all('central_activity_logs', { filterOverride: { work_item_id: workId }, sort: '-occurred_at,-id' }, tracker),
      this.all('central_artifacts', { filterOverride: { work_item_id: workId }, sort: '-captured_at,-id' }, tracker),
    ]);
    return {
      source: this.centralSource(),
      completeness: tracker.value(),
      section: sections[0] ?? null,
      project: projects[0] ?? null,
      current_stage: stages[0] ?? null,
      work_item: selected,
      milestones,
      activity_logs: activityLogs,
      artifacts,
    };
  }

  async centralReferenceAndRules({ section = '', reviewState = 'all' } = {}) {
    if (!['all', 'due', 'valid', 'needs_review', 'expired'].includes(reviewState)) fail('invalid_review_state');
    const tracker = this.tracker();
    let sectionRow = null;
    if (String(section).trim()) {
      const sections = await this.all('central_sections', { filterOverride: exactLookupFilter(section), sort: 'id' }, tracker);
      if (sections.length !== 1) fail('central_section_not_found_or_ambiguous', 404);
      [sectionRow] = sections;
    }
    const filterOverride = sectionRow ? { section_id: numeric(sectionRow.id) } : undefined;
    let documents = await this.all('central_reference_documents', { filterOverride, sort: '-last_verified_at,-id' }, tracker);
    const rules = await this.all('central_global_rules', { filterOverride, sort: 'rule_code,id' }, tracker);
    if (reviewState === 'due') documents = documents.filter((row) => this.reviewDue(row));
    else if (reviewState === 'valid') documents = documents.filter((row) => row.status === '有效' && !this.reviewDue(row));
    else if (reviewState === 'needs_review') documents = documents.filter((row) => row.status === '待复查' || row.review_due === true);
    else if (reviewState === 'expired') documents = documents.filter((row) => row.status === '已过期');
    return {
      source: this.centralSource(),
      completeness: tracker.value(),
      section: sectionRow,
      review_state: reviewState,
      reference_documents: documents.map((row) => ({ ...row, computed_review_due: this.reviewDue(row) })),
      global_rules: rules,
    };
  }
}

export const DATA_GROUPS = Object.freeze({
  central: CENTRAL_OBJECT_TYPES,
  domains: DOMAIN_OBJECT_TYPES,
});
