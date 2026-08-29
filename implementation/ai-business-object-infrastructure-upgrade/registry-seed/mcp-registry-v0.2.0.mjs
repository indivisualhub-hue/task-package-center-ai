const entry = ({ collection, domain, fields, textFields = [], relations = {}, label }) => Object.freeze({
  collection,
  domain,
  label,
  fields: Object.freeze([...fields]),
  textFields: Object.freeze([...textFields]),
  relations: Object.freeze({ ...relations }),
});

export const REGISTRY_VERSION = 'central-platform-readonly-registry-v0.2.0';

export const REGISTRY = Object.freeze({
  projects: entry({
    collection: 'ai_core_v01_projects', domain: 'core', label: 'Project',
    fields: ['id', 'name', 'description', 'status', 'memory_project_name', 'createdAt', 'updatedAt'],
    textFields: ['name', 'description', 'status'],
  }),
  objectives: entry({
    collection: 'ai_core_v01_objectives', domain: 'core', label: 'Objective',
    fields: ['id', 'title', 'description', 'priority', 'status', 'project', 'createdAt', 'updatedAt'],
    textFields: ['title', 'description', 'priority', 'status'], relations: { project: 'project_id' },
  }),
  tasks: entry({
    collection: 'ai_core_v01_tasks', domain: 'core', label: 'Task',
    fields: ['id', 'title', 'status', 'priority', 'due_date', 'project', 'objective', 'source_proposal', 'source_proposal_key', 'createdAt', 'updatedAt'],
    textFields: ['title', 'status', 'priority', 'source_proposal_key'],
    relations: { project: 'project_id', objective: 'objective_id', source_proposal: 'source_proposal_id' },
  }),
  decisions: entry({
    collection: 'ai_core_v01_decisions', domain: 'core', label: 'Decision',
    fields: ['id', 'title', 'content', 'reason', 'status', 'project', 'createdAt', 'updatedAt'],
    textFields: ['title', 'content', 'reason', 'status'], relations: { project: 'project_id' },
  }),
  risks: entry({
    collection: 'ai_core_v01_risks', domain: 'core', label: 'Risk',
    fields: ['id', 'description', 'level', 'status', 'mitigation', 'project', 'createdAt', 'updatedAt'],
    textFields: ['description', 'level', 'status', 'mitigation'], relations: { project: 'project_id' },
  }),
  change_proposals: entry({
    collection: 'ai_core_v01_change_proposals', domain: 'core', label: 'Change Proposal',
    fields: ['id', 'title', 'description', 'status', 'action_type', 'target_object', 'impact', 'execution_status', 'proposed_task_title', 'idempotency_key', 'project', 'created_task', 'createdAt', 'updatedAt'],
    textFields: ['title', 'description', 'status', 'action_type', 'target_object', 'impact', 'execution_status'],
    relations: { project: 'project_id', created_task: 'created_task_id' },
  }),
  evidences: entry({
    collection: 'ai_core_v01_evidences', domain: 'core', label: 'Evidence',
    fields: ['id', 'evidence_type', 'content', 'created_time', 'task', 'decision', 'change_proposal', 'createdAt', 'updatedAt'],
    textFields: ['evidence_type', 'content'],
    relations: { task: 'task_id', decision: 'decision_id', change_proposal: 'change_proposal_id' },
  }),
  agents: entry({
    collection: 'ai_core_v01_agents', domain: 'core', label: 'Agent',
    fields: ['id', 'name', 'provider', 'status', 'purpose', 'createdAt', 'updatedAt'],
    textFields: ['name', 'provider', 'status', 'purpose'],
  }),
  requirements: entry({
    collection: 'ai_se_v01_requirements', domain: 'software_engineering', label: 'Requirement',
    fields: ['id', 'title', 'description', 'priority', 'status', 'project', 'createdAt', 'updatedAt'],
    textFields: ['title', 'description', 'priority', 'status'], relations: { project: 'project_id' },
  }),
  features: entry({
    collection: 'ai_se_v01_features', domain: 'software_engineering', label: 'Feature',
    fields: ['id', 'title', 'description', 'status', 'project', 'requirement', 'createdAt', 'updatedAt'],
    textFields: ['title', 'description', 'status'], relations: { project: 'project_id', requirement: 'requirement_id' },
  }),
  work_packages: entry({
    collection: 'ai_se_v01_work_packages', domain: 'software_engineering', label: 'Work Package',
    fields: ['id', 'title', 'objective', 'status', 'project', 'feature', 'createdAt', 'updatedAt'],
    textFields: ['title', 'objective', 'status'], relations: { project: 'project_id', feature: 'feature_id' },
  }),
  work_package_tasks: entry({
    collection: 'ai_se_v01_work_package_tasks', domain: 'software_engineering', label: 'Work Package Task Link',
    fields: ['id', 'work_package', 'task', 'createdAt', 'updatedAt'],
    relations: { work_package: 'work_package_id', task: 'task_id' },
  }),
  tests: entry({
    collection: 'ai_se_v01_tests', domain: 'software_engineering', label: 'Test Case',
    fields: ['id', 'title', 'test_type', 'expected_result', 'status', 'feature', 'createdAt', 'updatedAt'],
    textFields: ['title', 'test_type', 'expected_result', 'status'], relations: { feature: 'feature_id' },
  }),
  bugs: entry({
    collection: 'ai_se_v01_bugs', domain: 'software_engineering', label: 'Bug',
    fields: ['id', 'title', 'severity', 'status', 'project', 'feature', 'createdAt', 'updatedAt'],
    textFields: ['title', 'severity', 'status'], relations: { project: 'project_id', feature: 'feature_id' },
  }),
  releases: entry({
    collection: 'ai_se_v01_releases', domain: 'software_engineering', label: 'Release',
    fields: ['id', 'version', 'description', 'status', 'release_date', 'project', 'createdAt', 'updatedAt'],
    textFields: ['version', 'description', 'status'], relations: { project: 'project_id' },
  }),
  governance_rules: entry({
    collection: 'ai_governance_rules', domain: 'governance', label: 'Governance Rule',
    fields: ['id', 'action_name', 'action_type', 'permission_mode', 'risk_level', 'description', 'createdAt', 'updatedAt'],
    textFields: ['action_name', 'action_type', 'permission_mode', 'risk_level', 'description'],
  }),
  workflows: entry({
    collection: 'workflows', domain: 'system_summary', label: 'Workflow Summary',
    fields: ['id', 'title', 'type', 'enabled', 'createdAt', 'updatedAt'],
    textFields: ['title', 'type'],
  }),
  executions: entry({
    collection: 'executions', domain: 'system_summary_internal', label: 'Workflow Health Input',
    fields: ['id', 'workflowId', 'status', 'createdAt', 'updatedAt'],
    relations: {},
  }),
  cockpit_modules: entry({
    collection: 'desktopRoutes', domain: 'system_summary', label: 'Cockpit Module',
    fields: ['id', 'parentId', 'type', 'title', 'hidden', 'createdAt', 'updatedAt'],
    textFields: ['title', 'type'],
  }),
  central_sections: entry({
    collection: 'zt_v01_sections', domain: 'central_platform', label: '中台板块',
    fields: ['id', 'name', 'summary', 'status', 'current_owner', 'createdAt', 'updatedAt'],
    textFields: ['name', 'summary', 'status', 'current_owner'],
  }),
  central_projects: entry({
    collection: 'zt_v01_projects', domain: 'central_platform', label: '中台项目',
    fields: [
      'id', 'section', 'name', 'goal', 'status', 'current_summary', 'current_stage_label',
      'current_milestone_label', 'current_owner', 'createdAt', 'updatedAt',
    ],
    textFields: ['name', 'goal', 'status', 'current_summary', 'current_stage_label', 'current_milestone_label', 'current_owner'],
    relations: { section: 'section_id' },
  }),
  central_project_stages: entry({
    collection: 'zt_v01_project_stages', domain: 'central_platform', label: '中台项目阶段',
    fields: ['id', 'project', 'name', 'sequence', 'target_result', 'status', 'result_summary', 'createdAt', 'updatedAt'],
    textFields: ['name', 'target_result', 'status', 'result_summary'],
    relations: { project: 'project_id' },
  }),
  central_work_items: entry({
    collection: 'zt_v01_work_items', domain: 'central_platform', label: '中台工作事项',
    fields: [
      'id', 'name', 'section', 'project', 'status', 'current_summary', 'current_stage',
      'current_milestone', 'confirmed_items', 'open_questions', 'next_action', 'next_plan_date',
      'trigger_condition', 'current_owner', 'business_updated_at', 'legacy_execution_link',
      'createdAt', 'updatedAt',
    ],
    textFields: [
      'name', 'status', 'current_summary', 'current_milestone', 'confirmed_items', 'open_questions',
      'next_action', 'trigger_condition', 'current_owner', 'legacy_execution_link',
    ],
    relations: { section: 'section_id', project: 'project_id', current_stage: 'current_stage_id' },
  }),
  central_milestones: entry({
    collection: 'zt_v01_milestones', domain: 'central_platform', label: '中台工作里程碑',
    fields: ['id', 'work_item', 'project_stage', 'name', 'status', 'achieved_date', 'result_summary', 'createdAt', 'updatedAt'],
    textFields: ['name', 'status', 'result_summary'],
    relations: { work_item: 'work_item_id', project_stage: 'project_stage_id' },
  }),
  central_activity_logs: entry({
    collection: 'zt_v01_activity_logs', domain: 'central_platform', label: '中台过程记录',
    fields: ['id', 'work_item', 'event_type', 'event_summary', 'occurred_at', 'recorded_by_role', 'detail_reference', 'createdAt', 'updatedAt'],
    textFields: ['event_type', 'event_summary', 'recorded_by_role', 'detail_reference'],
    relations: { work_item: 'work_item_id' },
  }),
  central_artifacts: entry({
    collection: 'zt_v01_artifacts', domain: 'central_platform', label: '中台成果资料',
    fields: ['id', 'work_item', 'name', 'artifact_type', 'description', 'reference', 'storage_status', 'captured_at', 'createdAt', 'updatedAt'],
    textFields: ['name', 'artifact_type', 'description', 'reference', 'storage_status'],
    relations: { work_item: 'work_item_id' },
  }),
  central_reference_documents: entry({
    collection: 'zt_v01_reference_documents', domain: 'central_platform', label: '中台长期基础资料',
    fields: [
      'id', 'section', 'name', 'scope', 'current_content', 'generated_at', 'last_verified_at',
      'recommended_review_date', 'status', 'supersedes', 'evidence_sources', 'event_triggers',
      'review_due', 'owner_role', 'createdAt', 'updatedAt',
    ],
    textFields: ['name', 'scope', 'current_content', 'status', 'evidence_sources', 'event_triggers', 'owner_role'],
    relations: { section: 'section_id', supersedes: 'supersedes_id' },
  }),
  central_global_rules: entry({
    collection: 'zt_v01_global_rules', domain: 'central_platform', label: '中台全局规则',
    fields: ['id', 'section', 'rule_code', 'title', 'content', 'application_note', 'status', 'createdAt', 'updatedAt'],
    textFields: ['rule_code', 'title', 'content', 'application_note', 'status'],
    relations: { section: 'section_id' },
  }),
});

export const PUBLIC_OBJECT_TYPES = Object.freeze(Object.keys(REGISTRY).filter((key) => (
  key !== 'executions' && REGISTRY[key].domain !== 'central_platform'
)));
export const CENTRAL_OBJECT_TYPES = Object.freeze(Object.keys(REGISTRY).filter((key) => REGISTRY[key].domain === 'central_platform'));
export const DOMAIN_OBJECT_TYPES = Object.freeze({
  core: PUBLIC_OBJECT_TYPES.filter((key) => REGISTRY[key].domain === 'core'),
  software_engineering: PUBLIC_OBJECT_TYPES.filter((key) => REGISTRY[key].domain === 'software_engineering'),
  governance: PUBLIC_OBJECT_TYPES.filter((key) => REGISTRY[key].domain === 'governance'),
});

export const HARD_DENY_TERMS = Object.freeze([
  'user', 'users', 'account', 'identity', 'role', 'roles', 'permission', 'permissions',
  'api key', 'apikey', 'api_key', 'password', 'secret', 'oauth secret', 'session', 'cookie',
  'environment', 'env', 'database', 'db connection', 'sql', 'backup', 'restore', 'raw log',
  'production', 'customer', 'order', 'payment', 'shipping',
]);

export function permissionResources() {
  return Object.values(REGISTRY).map((item) => ({
    name: item.collection,
    usingActionsConfig: true,
    actions: [{ name: 'list', fields: [...item.fields] }, { name: 'get', fields: [...item.fields] }],
  }));
}

export function outputFields(item) {
  return [...new Set([
    ...item.fields.filter((field) => !Object.hasOwn(item.relations, field)),
    ...Object.values(item.relations),
  ])];
}

export function registryManifest() {
  return Object.fromEntries(Object.entries(REGISTRY).map(([key, item]) => [key, {
    collection: item.collection,
    domain: item.domain,
    fields: [...item.fields],
    outputFields: outputFields(item),
    allowedActions: ['list', 'get'],
  }]));
}
