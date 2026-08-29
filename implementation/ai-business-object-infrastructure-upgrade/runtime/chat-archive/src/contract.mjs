import { createHash } from 'node:crypto';

const requiredValidator = [{ name: 'required' }];
const enumColors = ['blue', 'green', 'orange', 'red', 'purple', 'cyan'];

const input = (name, title, { required = true, unique = false } = {}) => ({
  name, title, type: 'string', interface: 'input', allowNull: !required, unique,
  ...(required ? { validators: requiredValidator } : {}),
});

const text = (name, title, { required = true } = {}) => ({
  name, title, type: 'text', interface: 'textarea', allowNull: !required,
  ...(required ? { validators: requiredValidator } : {}),
});

const integer = (name, title, { required = true, defaultValue } = {}) => ({
  name, title, type: 'integer', interface: 'integer', allowNull: !required,
  ...(defaultValue === undefined ? {} : { defaultValue }),
  ...(required ? { validators: requiredValidator } : {}),
});

const datetime = (name, title, { required = true } = {}) => ({
  name, title, type: 'date', interface: 'datetime', allowNull: !required,
  ...(required ? { validators: requiredValidator } : {}),
});

const select = (name, title, values, { required = true, defaultValue } = {}) => ({
  name, title, type: 'string', interface: 'select', allowNull: !required,
  enum: values.map((value, index) => ({ value, label: value, color: enumColors[index % enumColors.length] })),
  ...(defaultValue === undefined ? {} : { defaultValue }),
  ...(required ? { validators: requiredValidator } : {}),
});

const belongsTo = ({ name, title, target, foreignKey, targetKey, reverseName }) => ({
  name, title, type: 'belongsTo', interface: 'm2o', target, foreignKey, targetKey,
  targetTitleField: targetKey, reverseName, onDelete: 'RESTRICT', constraints: true,
  allowNull: false, validators: requiredValidator,
});

const dataType = () => select('data_type', '数据类型', ['正式记录', '测试记录'], { defaultValue: '正式记录' });
const firstBatch = () => input('first_ingest_batch', '首次导入批次');

export const CHAT_COLLECTIONS = Object.freeze([
  Object.freeze({
    objectType: 'conversation_memory',
    name: 'zt_chat_v01_conversations',
    title: '聊天记录｜会话表',
    label: '聊天记录会话',
    titleField: 'conversation_key',
    purpose: '隔离环境正式聊天记录会话只读模型；普通 AI 身份只读，受控导入程序写入。',
    fields: [
      dataType(),
      input('conversation_key', '会话稳定键', { unique: true }),
      input('source_system', '来源系统'),
      input('account_range_alias', '账号范围'),
      input('source_thread_ref', 'Codex任务ID'),
      input('title', '任务标题', { required: false }),
      select('manual_archive_confirmation', '归档确认', ['未确认', '已确认'], { defaultValue: '未确认' }),
      select('ingest_status', '导入状态', ['待导入', '已导入', '冲突停止'], { defaultValue: '待导入' }),
      firstBatch(),
    ],
    indexes: [
      { name: 'idx_zt_chat_v01_conversations_conversation_key', fields: ['conversation_key'], unique: true },
      { name: 'idx_zt_chat_v01_conversations_source_thread', fields: ['source_thread_ref'], unique: true },
      { name: 'idx_zt_chat_v01_conversations_data_type', fields: ['data_type'], unique: false },
    ],
  }),
  Object.freeze({
    objectType: 'message_memory',
    name: 'zt_chat_v01_messages',
    title: '聊天记录｜消息表',
    label: '聊天记录消息',
    titleField: 'message_key',
    purpose: '隔离环境聊天记录可见用户消息与 AI 回复原文只读模型；不保存隐藏内容、工具调用或工具返回。',
    fields: [
      dataType(),
      input('message_key', '消息稳定键', { unique: true }),
      belongsTo({
        name: 'conversation_ref', title: '所属会话', target: 'zt_chat_v01_conversations',
        foreignKey: 'conversation_key', targetKey: 'conversation_key', reverseName: 'messages',
      }),
      input('source_message_id', 'Codex原消息ID'),
      integer('source_sequence', '原始顺序'),
      datetime('source_occurred_at', '原始时间'),
      select('role', '用户/AI角色', ['user', 'assistant']),
      input('phase', '消息阶段', { required: false }),
      text('visible_original_text', '可搜索原文'),
      text('original_visible_content_json', '原始可见内容结构'),
      integer('content_bytes', '字节数'),
      input('original_sha256', '内容指纹'),
      firstBatch(),
    ],
    indexes: [
      { name: 'idx_zt_chat_v01_messages_message_key', fields: ['message_key'], unique: true },
      { name: 'idx_zt_chat_v01_messages_source_message', fields: ['source_message_id'], unique: true },
      { name: 'idx_zt_chat_v01_messages_conversation_sequence', fields: ['conversation_key', 'source_sequence'], unique: true },
      { name: 'idx_zt_chat_v01_messages_data_type', fields: ['data_type'], unique: false },
    ],
  }),
  Object.freeze({
    objectType: 'attachment_memory',
    name: 'zt_chat_v01_assets',
    title: '聊天记录｜附件表',
    label: '聊天记录附件',
    titleField: 'asset_key',
    purpose: '隔离环境聊天附件只读索引；对象内容保存在受控私有对象存储中。',
    fields: [
      dataType(),
      input('asset_key', '附件稳定键', { unique: true }),
      belongsTo({
        name: 'message_ref', title: '所属消息', target: 'zt_chat_v01_messages',
        foreignKey: 'message_key', targetKey: 'message_key', reverseName: 'attachments',
      }),
      input('source_attachment_id', '原附件标识'),
      integer('message_sequence', '消息内顺序'),
      input('original_filename', '原文件名', { required: false }),
      input('mime', '文件类型'),
      integer('bytes', '字节数'),
      input('sha256', '文件指纹'),
      input('r2_object_key', '对象存储位置', { unique: true }),
      firstBatch(),
    ],
    indexes: [
      { name: 'idx_zt_chat_v01_assets_asset_key', fields: ['asset_key'], unique: true },
      { name: 'idx_zt_chat_v01_assets_source_attachment', fields: ['source_attachment_id'], unique: true },
      { name: 'idx_zt_chat_v01_assets_r2_object_key', fields: ['r2_object_key'], unique: true },
      { name: 'idx_zt_chat_v01_assets_data_type', fields: ['data_type'], unique: false },
    ],
  }),
  Object.freeze({
    objectType: 'ingest_ledger_memory',
    name: 'zt_chat_v01_ingest_ledger',
    title: '聊天记录｜导入台账',
    label: '聊天记录导入台账',
    titleField: 'ingest_key',
    purpose: '隔离环境单会话导入批次、去重、冲突与证据台账；正文与附件不写入台账。',
    fields: [
      dataType(),
      input('ingest_key', '导入批次键', { unique: true }),
      belongsTo({
        name: 'conversation_ref', title: '所属会话', target: 'zt_chat_v01_conversations',
        foreignKey: 'conversation_key', targetKey: 'conversation_key', reverseName: 'ingest_ledgers',
      }),
      input('source_system', '来源系统'),
      input('source_thread_ref', '来源任务ID'),
      input('source_file_sha256', '来源文件指纹'),
      integer('source_file_bytes', '来源文件大小'),
      input('parser_version', '解析版本'),
      input('plane_approval_ref', 'Plane批准指针'),
      integer('expected_count', '预期消息数'),
      integer('written_count', '写入消息数', { defaultValue: 0 }),
      integer('deduplicated_count', '去重消息数', { defaultValue: 0 }),
      integer('failed_count', '失败消息数', { defaultValue: 0 }),
      integer('attachment_count', '附件数量', { defaultValue: 0 }),
      select('status', '状态', ['dry_run', 'running', 'completed', 'conflict', 'failed'], { defaultValue: 'dry_run' }),
      text('failure_summary', '失败摘要', { required: false }),
      input('canonical_sha256', '整体指纹'),
      datetime('started_at', '开始时间'),
      datetime('completed_at', '完成时间', { required: false }),
      input('evidence_reference', '证据指针'),
    ],
    compatibilityFields: [
      input('source_checkpoint_ref', '兼容字段｜旧检查点引用', { required: false }),
      datetime('source_checkpoint_at', '兼容字段｜旧检查点时间', { required: false }),
      integer('canonical_bytes', '兼容字段｜旧规范字节数', { required: false }),
      text('source_scope', '兼容字段｜旧来源范围', { required: false }),
    ],
    indexes: [
      { name: 'idx_zt_chat_v01_ingest_ledger_ingest_key', fields: ['ingest_key'], unique: true },
      { name: 'idx_zt_chat_v01_ingest_ledger_conversation', fields: ['conversation_key'], unique: false },
      { name: 'idx_zt_chat_v01_ingest_ledger_data_type', fields: ['data_type'], unique: false },
    ],
  }),
]);

export const CHAT_OBJECT_TYPES = Object.freeze(CHAT_COLLECTIONS.map((definition) => definition.objectType));
export const CHAT_COLLECTION_NAMES = Object.freeze(CHAT_COLLECTIONS.map((definition) => definition.name));

export function rows(payload) {
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.rows)) return payload.data.rows;
  if (Array.isArray(payload?.rows)) return payload.rows;
  return [];
}

export function descriptorFromMeta(definition, meta) {
  const fieldsByName = new Map((meta.fields ?? []).map((field) => [field.name, field]));
  const system = ['id', 'createdAt', 'updatedAt'];
  const logicalFields = [...system.slice(0, 1), ...definition.fields.map((field) => field.name), ...system.slice(1)];
  const fields = logicalFields.map((name) => {
    const field = fieldsByName.get(name);
    if (!field) throw new Error(`metadata_field_missing:${definition.name}:${name}`);
    const relation = field.type === 'belongsTo' ? {
      foreign_key: field.foreignKey,
      target_type: CHAT_COLLECTIONS.find((definition) => definition.name === field.target)?.objectType ?? null,
      target_collection: field.target,
      target_key: field.targetKey,
      required: field.allowNull === false,
      cardinality: 'one',
      on_delete: field.onDelete,
    } : null;
    return {
      name,
      title: field.title ?? name,
      type: field.type,
      interface: field.interface ?? null,
      required: field.allowNull === false,
      nullable: field.allowNull !== false,
      unique: field.unique === true,
      default: field.defaultValue ?? null,
      enum: Array.isArray(field.enum) ? field.enum.map((item) => item?.value ?? item) : [],
      writable: false,
      relation,
    };
  });
  const relations = Object.fromEntries(fields.filter((field) => field.relation).map((field) => [field.name, field.relation]));
  const outputFields = logicalFields.map((name) => relations[name]?.foreign_key ?? name);
  const nonRelation = logicalFields.filter((name) => !relations[name]);
  return {
    fields,
    logical_fields: logicalFields,
    output_fields: [...new Set(outputFields)],
    writable_fields: [],
    required_create: [],
    nullable_fields: fields.filter((field) => field.nullable).map((field) => field.name),
    text_fields: fields.filter((field) => ['string', 'text'].includes(field.type)).map((field) => field.name),
    filter_fields: logicalFields,
    sort_fields: nonRelation.filter((name) => fieldsByName.get(name)?.type !== 'text'),
    relations,
  };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

export function registryVersion(rowsBefore, replacements) {
  const byType = new Map(replacements.map((row) => [row.object_type, row]));
  const normalized = rowsBefore
    .filter((row) => row.active === true && row.environment === 'isolated_staging')
    .map((row) => byType.get(row.object_type) ?? {
      object_type: row.object_type,
      collection_name: row.collection_name,
      zh_name: row.zh_name,
      domain: row.domain,
      purpose: row.purpose,
      business_object: row.business_object,
      access_profile: row.access_profile,
      title_field: row.title_field,
      schema: JSON.parse(row.schema_json),
      queryable: row.queryable,
      exact_readable: row.exact_readable,
      create_allowed: row.create_allowed,
      update_allowed: row.update_allowed,
      delete_allowed: row.delete_allowed,
      sensitive_level: row.sensitive_level,
      environment: row.environment,
      active: row.active,
    })
    .sort((left, right) => left.object_type.localeCompare(right.object_type));
  const digest = createHash('sha256').update(JSON.stringify(canonical(normalized))).digest('hex').slice(0, 24);
  return `bo-registry-sha256-${digest}`;
}

export function contractSummary() {
  return CHAT_COLLECTIONS.map((definition) => ({
    object_type: definition.objectType,
    collection: definition.name,
    field_count: definition.fields.length + 3,
    business_fields: definition.fields.map((field) => field.name),
    indexes: definition.indexes,
    relations: definition.fields.filter((field) => field.type === 'belongsTo').map((field) => ({
      field: field.name,
      target: field.target,
      foreign_key: field.foreignKey,
      target_key: field.targetKey,
      on_delete: field.onDelete,
    })),
    hidden_compatibility_fields: (definition.compatibilityFields ?? []).map((field) => field.name),
  }));
}
