const RESOURCES = Object.freeze({
  projects: {
    collection: 'ai_core_v01_projects',
    fields: ['id', 'name', 'description', 'status', 'createdAt', 'updatedAt'],
  },
  tasks: {
    collection: 'ai_core_v01_tasks',
    fields: ['id', 'title', 'status', 'priority', 'due_date', 'project', 'source_proposal_key', 'createdAt', 'updatedAt'],
  },
  audits: {
    collection: 'ai_pm_v02_task_change_logs',
    fields: ['id', 'action_key', 'operation', 'project_id', 'task_id', 'field_name', 'before_snapshot', 'requested_change', 'after_snapshot', 'result', 'approval_mode', 'createdAt', 'updatedAt'],
  },
});

export class UpstreamError extends Error {
  constructor(code, status = 502) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function payloadRecord(payload) {
  const value = payload?.data?.data ?? payload?.data ?? payload;
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function safeRecord(type, record) {
  const fields = RESOURCES[type].fields;
  const output = {};
  for (const field of fields) {
    if (!Object.hasOwn(record, field)) continue;
    const value = record[field];
    if (value && typeof value === 'object' && field === 'project') output.project_id = value.id ?? null;
    else if (field === 'project') output.project_id = value;
    else if (typeof value === 'string') output[field] = value.slice(0, 12000);
    else if (value === null || ['number', 'boolean'].includes(typeof value)) output[field] = value;
  }
  return output;
}

export class NocoBaseClient {
  constructor({ baseUrl, apiKey, role, fetchImpl = fetch, timeoutMs = 12000 }) {
    this.baseUrl = String(baseUrl).replace(/\/$/, '');
    this.apiKey = apiKey;
    this.role = role;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async request(path, { method = 'GET', body } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response;
    try {
      response = await this.fetchImpl(new URL(path, this.baseUrl), {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          'X-Role': this.role,
          'X-Timezone': '+08:00',
          'X-Locale': 'zh-CN',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new UpstreamError('upstream_unavailable');
    } finally {
      clearTimeout(timer);
    }
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > 300000) throw new UpstreamError('upstream_response_too_large');
    let payload;
    try { payload = text ? JSON.parse(text) : {}; } catch { throw new UpstreamError('upstream_invalid_response'); }
    if (!response.ok) {
      if ([401, 403].includes(response.status)) throw new UpstreamError('upstream_access_denied', 502);
      if (response.status === 404) throw new UpstreamError('record_not_found', 404);
      if ([409, 422].includes(response.status)) throw new UpstreamError('upstream_validation_failed', 422);
      throw new UpstreamError('upstream_request_failed');
    }
    return payload;
  }

  async get(type, id) {
    const resource = RESOURCES[type];
    if (!resource || !/^\d+$/.test(String(id))) throw new UpstreamError('record_not_found', 404);
    const query = new URLSearchParams({ fields: resource.fields.join(',') });
    const payload = await this.request(`/api/${resource.collection}:get/${encodeURIComponent(id)}?${query}`);
    const record = payloadRecord(payload);
    if (!record?.id) throw new UpstreamError('record_not_found', 404);
    return safeRecord(type, record);
  }

  async create(type, values) {
    const resource = RESOURCES[type];
    if (!resource || type === 'projects') throw new UpstreamError('resource_not_allowed', 403);
    const payload = await this.request(`/api/${resource.collection}:create`, { method: 'POST', body: values });
    const record = payloadRecord(payload);
    if (!record?.id) throw new UpstreamError('upstream_write_identity_missing');
    return this.get(type, record.id);
  }

  async updateTask(id, changes) {
    await this.request(`/api/${RESOURCES.tasks.collection}:update/${encodeURIComponent(id)}`, { method: 'POST', body: changes });
    return this.get('tasks', id);
  }
}

export const RESOURCE_MANIFEST = RESOURCES;
