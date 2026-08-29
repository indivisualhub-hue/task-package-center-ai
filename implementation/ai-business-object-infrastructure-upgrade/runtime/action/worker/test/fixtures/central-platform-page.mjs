const row = (child) => ({ 'x-component': 'Grid.Row', properties: { content: child } });

const markdown = (content) => row({
  'x-component': 'Grid.Col',
  properties: {
    card: {
      'x-component': 'Markdown.Void',
      'x-component-props': { content },
    },
  },
});

const fieldNode = (collection, field, required = false) => ({
  'x-component': 'CollectionField',
  'x-collection-field': `${collection}.${field}`,
  required,
});

const table = ({ collection, title, fields, filter, sort = ['-updatedAt'], pageSize = 20, edit = false }) => {
  const columns = Object.fromEntries(fields.map((field, index) => [
    `column_${index + 1}`,
    {
      'x-component': 'TableV2.Column',
      'x-decorator': 'TableV2.Column.Decorator',
      properties: { field: fieldNode(collection, field) },
    },
  ]));
  if (edit) {
    columns.edit = {
      'x-component': 'TableV2.Column',
      properties: {
        edit: {
          title: '编辑工作事项',
          'x-component': 'Action.Link',
          'x-use-component-props': 'useUpdateActionProps',
          properties: {
            drawer: {
              'x-decorator': 'FormBlockProvider',
              'x-use-decorator-props': 'useEditFormBlockDecoratorProps',
              'x-decorator-props': { collection },
              properties: { hidden_editor_field: fieldNode(collection, 'confirmed_items') },
            },
          },
        },
      },
    };
  }
  return row({
    'x-decorator': 'TableBlockProvider',
    'x-decorator-props': {
      collection,
      action: 'list',
      params: { pageSize, ...(filter ? { filter } : {}), ...(sort ? { sort } : {}) },
    },
    'x-component': 'CardItem',
    'x-component-props': { title },
    properties: {
      actions: { 'x-component': 'ActionBar' },
      table: { 'x-component': 'TableV2', properties: columns },
    },
  });
};

const createForm = ({ collection, title, fields }) => row({
  'x-component': 'CardItem',
  'x-component-props': { title },
  properties: {
    provider: {
      'x-decorator': 'FormBlockProvider',
      'x-decorator-props': { collection },
      'x-use-decorator-props': 'useCreateFormBlockDecoratorProps',
      properties: {
        form: {
          'x-component': 'FormV2',
          'x-use-component-props': 'useCreateFormBlockProps',
          properties: {
            fields: {
              'x-component': 'Grid',
              properties: Object.fromEntries(fields.map(({ name, required }) => [name, fieldNode(collection, name, required)])),
            },
            submit: { title: '新增工作事项', 'x-component': 'Action', 'x-use-component-props': 'useCreateActionProps' },
          },
        },
      },
    },
  },
});

const definitions = Object.freeze({
  central_sections: {
    collection: 'zt_v01_sections',
    fields: ['id', 'name', 'summary', 'status', 'current_owner', 'createdAt', 'updatedAt'],
    required: ['name'],
    relations: {},
  },
  central_projects: {
    collection: 'zt_v01_projects',
    fields: ['id', 'section', 'name', 'goal', 'status', 'current_summary', 'current_stage_label', 'current_milestone_label', 'current_owner', 'createdAt', 'updatedAt'],
    required: ['section', 'name', 'goal', 'status'],
    relations: { section: 'section_id' },
  },
  central_project_stages: {
    collection: 'zt_v01_project_stages',
    fields: ['id', 'project', 'name', 'sequence', 'target_result', 'status', 'result_summary', 'createdAt', 'updatedAt'],
    required: ['project', 'name', 'sequence'],
    relations: { project: 'project_id' },
  },
  central_work_items: {
    collection: 'zt_v01_work_items',
    fields: ['id', 'name', 'section', 'project', 'status', 'current_summary', 'current_stage', 'current_milestone', 'confirmed_items', 'open_questions', 'next_action', 'next_plan_date', 'trigger_condition', 'current_owner', 'business_updated_at', 'legacy_execution_link', 'createdAt', 'updatedAt'],
    required: ['name', 'section', 'status', 'current_summary', 'confirmed_items', 'open_questions', 'next_action', 'current_owner', 'business_updated_at'],
    relations: { section: 'section_id', project: 'project_id', current_stage: 'current_stage_id' },
  },
  central_milestones: {
    collection: 'zt_v01_milestones',
    fields: ['id', 'work_item', 'project_stage', 'name', 'status', 'achieved_date', 'result_summary', 'createdAt', 'updatedAt'],
    required: ['work_item', 'name'],
    relations: { work_item: 'work_item_id', project_stage: 'project_stage_id' },
  },
  central_activity_logs: {
    collection: 'zt_v01_activity_logs',
    fields: ['id', 'work_item', 'event_type', 'event_summary', 'occurred_at', 'recorded_by_role', 'detail_reference', 'createdAt', 'updatedAt'],
    required: ['work_item', 'event_type', 'event_summary'],
    relations: { work_item: 'work_item_id' },
  },
  central_artifacts: {
    collection: 'zt_v01_artifacts',
    fields: ['id', 'work_item', 'name', 'artifact_type', 'description', 'storage_status', 'reference', 'captured_at', 'createdAt', 'updatedAt'],
    required: ['work_item', 'name', 'artifact_type'],
    relations: { work_item: 'work_item_id' },
  },
  central_reference_documents: {
    collection: 'zt_v01_reference_documents',
    fields: ['id', 'section', 'name', 'scope', 'current_content', 'generated_at', 'last_verified_at', 'recommended_review_date', 'status', 'supersedes', 'evidence_sources', 'event_triggers', 'review_due', 'owner_role', 'createdAt', 'updatedAt'],
    required: ['section', 'name', 'scope'],
    relations: { section: 'section_id', supersedes: 'supersedes_id' },
  },
  central_global_rules: {
    collection: 'zt_v01_global_rules',
    fields: ['id', 'section', 'rule_code', 'title', 'content', 'application_note', 'status', 'createdAt', 'updatedAt'],
    required: ['section', 'rule_code', 'title'],
    relations: { section: 'section_id' },
  },
});

const relationTargets = Object.freeze({
  central_projects: { section: 'central_sections' },
  central_project_stages: { project: 'central_projects' },
  central_work_items: { section: 'central_sections', project: 'central_projects', current_stage: 'central_project_stages' },
  central_milestones: { work_item: 'central_work_items', project_stage: 'central_project_stages' },
  central_activity_logs: { work_item: 'central_work_items' },
  central_artifacts: { work_item: 'central_work_items' },
  central_reference_documents: { section: 'central_sections', supersedes: 'central_reference_documents' },
  central_global_rules: { section: 'central_sections' },
});

function makeEntry(objectType, definition) {
  const relations = Object.fromEntries(Object.entries(definition.relations).map(([name, foreignKey]) => [name, {
    foreign_key: foreignKey,
    target_type: relationTargets[objectType]?.[name] ?? null,
  }]));
  return {
    objectType,
    collection: definition.collection,
    label: objectType,
    titleField: definition.fields.includes('name') ? 'name' : definition.fields.includes('title') ? 'title' : null,
    fields: definition.fields.map((name) => ({
      name,
      title: name,
      required: definition.required.includes(name),
      relation: relations[name] ?? null,
    })),
    logical_fields: definition.fields,
    output_fields: [...definition.fields.filter((name) => !relations[name]), ...Object.values(relations).map((relation) => relation.foreign_key)],
    filter_fields: [...definition.fields, ...Object.values(relations).map((relation) => relation.foreign_key)],
    sort_fields: definition.fields.filter((name) => !relations[name]),
    relations,
  };
}

export function makeUiFixture({
  projectFields = ['name', 'goal', 'status', 'current_stage_label', 'current_milestone_label', 'current_owner', 'updatedAt'],
  firstText = '# 中台\n\n## 中台开发与迭代\n\n当前范围仅为 isolated staging。',
  includeUnknown = false,
  omitWorkItemTable = false,
  duplicateProjectTable = false,
  effectiveActions = null,
  fieldDisplayTitles = {},
} = {}) {
  const entries = Object.entries(definitions).map(([objectType, definition]) => makeEntry(objectType, definition));
  const projectedDisplayTitles = Object.fromEntries(entries.map((entry) => [
    entry.collection,
    Object.fromEntries(entry.fields.map((field) => [field.name, field.title])),
  ]));
  projectedDisplayTitles.zt_v01_projects = {
    ...projectedDisplayTitles.zt_v01_projects,
    name: '项目名称',
    goal: '总目标',
    status: '当前状态',
  };
  for (const [collection, overrides] of Object.entries(fieldDisplayTitles)) {
    projectedDisplayTitles[collection] ??= {};
    for (const [field, title] of Object.entries(overrides)) {
      if (title === null) delete projectedDisplayTitles[collection][field];
      else projectedDisplayTitles[collection][field] = title;
    }
  }
  const rows = [
    markdown(firstText),
    table({ collection: 'zt_v01_projects', title: '当前项目', fields: projectFields, filter: { name: { $eq: '中台 V1' } } }),
    table({ collection: 'zt_v01_project_stages', title: '中台 V1 · 粗阶段', fields: ['sequence', 'name', 'status', 'target_result', 'result_summary'], sort: ['sequence'] }),
    markdown('## 工作事项\n\n主状态不使用失败。'),
    ...(omitWorkItemTable ? [] : [table({ collection: 'zt_v01_work_items', title: '真实工作事项', fields: ['name', 'status', 'current_summary', 'current_stage', 'current_milestone', 'next_action', 'current_owner', 'business_updated_at'], filter: { project_id: { $eq: 101 } }, edit: true })]),
    createForm({
      collection: 'zt_v01_work_items',
      title: '新增工作事项（原生表单）',
      fields: [
        { name: 'name', required: true }, { name: 'section', required: true }, { name: 'project', required: false },
        { name: 'status', required: true }, { name: 'current_summary', required: true }, { name: 'current_stage', required: false },
        { name: 'current_milestone', required: false }, { name: 'confirmed_items', required: true }, { name: 'open_questions', required: true },
        { name: 'next_action', required: true }, { name: 'next_plan_date', required: false }, { name: 'trigger_condition', required: false },
        { name: 'current_owner', required: true }, { name: 'business_updated_at', required: true }, { name: 'legacy_execution_link', required: false },
      ],
    }),
    markdown('## 里程碑 / 过程记录 / 成果资料'),
    table({ collection: 'zt_v01_milestones', title: '工作里程碑', fields: ['work_item', 'project_stage', 'name', 'status', 'achieved_date', 'result_summary'] }),
    table({ collection: 'zt_v01_activity_logs', title: '过程记录', fields: ['work_item', 'event_type', 'event_summary', 'occurred_at', 'recorded_by_role', 'detail_reference'], sort: ['-occurred_at'] }),
    table({ collection: 'zt_v01_artifacts', title: '成果资料', fields: ['work_item', 'name', 'artifact_type', 'description', 'storage_status', 'reference', 'captured_at'] }),
    markdown('## 长期基础资料与复查'),
    table({ collection: 'zt_v01_reference_documents', title: '长期基础资料', fields: ['name', 'scope', 'status', 'last_verified_at', 'recommended_review_date', 'review_due', 'event_triggers', 'evidence_sources', 'owner_role'] }),
    table({ collection: 'zt_v01_global_rules', title: '中台全局规则', fields: ['rule_code', 'title', 'content', 'application_note', 'status'], sort: ['rule_code'] }),
    markdown('## 执行子系统边界'),
  ];
  if (duplicateProjectTable) rows.push(table({ collection: 'zt_v01_projects', title: '当前项目（第二视图）', fields: ['name', 'status'], filter: { name: { $eq: '中台 V1' } } }));
  if (includeUnknown) rows.push(row({ 'x-component': 'PluginSecretWidget', 'x-component-props': { internal: 'do-not-expose' } }));
  const contentProperties = Object.fromEntries(rows.map((value, index) => [`block_${String(index + 1).padStart(2, '0')}`, value]));
  const source = {
    routes: [
      { id: 900, parentId: null, type: 'page', title: '中台', schemaUid: 'ztv1page001', hidden: false, hideInMenu: false, sort: 900 },
      { id: 901, parentId: 900, type: 'tabs', title: '中台开发与迭代', schemaUid: 'ztv1grid001', hidden: true, hideInMenu: true, sort: 1 },
    ],
    page_schema: { 'x-component': 'Page' },
    content_schema: { 'x-component': 'Grid', properties: contentProperties },
    field_display_titles_by_collection: projectedDisplayTitles,
    effective_actions_by_block: effectiveActions,
  };
  const registry = {
    version: 'registry-ui-fixture-v1',
    entries,
    get(type) {
      const value = entries.find((entry) => entry.objectType === type);
      if (!value) throw Object.assign(new Error('object_type_not_allowed'), { status: 403 });
      return value;
    },
  };
  const records = {
    central_sections: [{ id: 100, name: '中台开发与迭代' }],
    central_projects: [{ id: 101, section_id: 100, name: '中台 V1', goal: '验证 placement', status: '进行中' }, { id: 102, section_id: 100, name: '未映射项目', goal: '无匹配筛选', status: '进行中' }],
    central_project_stages: [{ id: 103, project_id: 101, name: 'U3', sequence: 3, status: '进行中' }],
    central_work_items: [{ id: 104, section_id: 100, project_id: 101, current_stage_id: 103, name: '同 ID 工作事项', status: '进行中' }],
  };
  const exact = async (objectType, recordId) => {
    const record = records[objectType]?.find((item) => Number(item.id) === Number(recordId));
    if (!record) throw Object.assign(new Error('record_not_found'), { status: 404 });
    return { ...record };
  };
  return { registry, source, records, exact };
}
