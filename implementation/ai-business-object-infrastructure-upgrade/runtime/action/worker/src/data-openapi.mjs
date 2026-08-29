const json = (schema) => ({ 'application/json': { schema } });

const dataEnvelope = {
  type: 'object',
  required: ['api_version', 'service_version', 'registry_version', 'request_id', 'generated_at', 'data'],
  properties: {
    api_version: { type: 'string', const: 'v2' },
    service_version: { type: 'string' },
    registry_version: { type: 'string' },
    request_id: { type: 'string' },
    generated_at: { type: 'string', format: 'date-time' },
    data: { type: 'object', additionalProperties: true },
  },
};

const errorEnvelope = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message', 'http_status', 'retryable', 'request_id'],
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        http_status: { type: 'integer' },
        retryable: { type: 'boolean' },
        request_id: { type: 'string' },
        details: { type: 'object', additionalProperties: true },
      },
    },
  },
};

const ok = { 200: { description: 'Unified data API response', content: json(dataEnvelope) } };
const errors = {
  400: { description: 'Invalid request', content: json(errorEnvelope) },
  401: { description: 'Unauthorized', content: json(errorEnvelope) },
  403: { description: 'Not allowed', content: json(errorEnvelope) },
  404: { description: 'Not found', content: json(errorEnvelope) },
  409: { description: 'Conflict', content: json(errorEnvelope) },
  413: { description: 'Request too large', content: json(errorEnvelope) },
  422: { description: 'Upstream validation failed', content: json(errorEnvelope) },
  502: { description: 'Upstream unavailable', content: json(errorEnvelope) },
};

const responses = () => ({ ...ok, ...errors });
const query = (name, schema = { type: 'string' }, required = false) => ({ name, in: 'query', required, schema });
const path = (name, schema = { type: 'string' }) => ({ name, in: 'path', required: true, schema });

const writeKey = {
  type: 'string',
  minLength: 8,
  maxLength: 120,
  pattern: '^[A-Za-z0-9._:-]+$',
};

const createBody = {
  type: 'object',
  additionalProperties: false,
  required: ['object_type', 'operation_key', 'values'],
  properties: {
    object_type: { type: 'string' },
    operation_key: writeKey,
    values: { type: 'object', additionalProperties: true },
  },
};

const updateBody = {
  type: 'object',
  additionalProperties: false,
  required: ['operation_key', 'expected_updated_at', 'changes'],
  properties: {
    operation_key: writeKey,
    expected_updated_at: { type: 'string', format: 'date-time' },
    changes: { type: 'object', additionalProperties: true },
  },
};

const deleteBody = {
  type: 'object',
  additionalProperties: false,
  required: ['operation_key', 'expected_updated_at'],
  properties: { operation_key: writeKey, expected_updated_at: { type: 'string', format: 'date-time' } },
};

export function dataApiPaths() {
  return {
    '/v2/data/manifest': {
      get: {
        operationId: 'getUnifiedDataManifest',
        summary: 'Read the authoritative runtime business-object manifest',
        'x-openai-isConsequential': false,
        parameters: [query('object_type')],
        responses: responses(),
      },
    },
    '/v2/data/objects': {
      get: {
        operationId: 'queryUnifiedDataObjects',
        summary: 'Read one cursor-paginated registered object type',
        'x-openai-isConsequential': false,
        parameters: [
          query('object_type', { type: 'string' }, true), query('query'), query('status'),
          query('project_id', { type: 'integer' }), query('relation_name'), query('relation_id', { type: 'integer' }),
          query('filters_json'), query('sort'), query('page', { type: 'integer', minimum: 1, maximum: 10000 }), query('page_size', { type: 'integer', minimum: 1, maximum: 50 }), query('cursor'),
        ],
        responses: responses(),
      },
      post: {
        operationId: 'createUnifiedDataObject',
        summary: 'Create one allowlisted object with an operation key and verified readback',
        'x-openai-isConsequential': true,
        requestBody: { required: true, content: json(createBody) },
        responses: responses(),
      },
    },
    '/v2/data/objects/{objectType}/{recordId}': {
      get: {
        operationId: 'getUnifiedDataObjectExact',
        summary: 'Read one exact registered object',
        'x-openai-isConsequential': false,
        parameters: [path('objectType'), path('recordId', { type: 'integer' })],
        responses: responses(),
      },
      patch: {
        operationId: 'updateUnifiedDataObject',
        summary: 'Update one allowlisted object with optimistic concurrency and verified readback',
        'x-openai-isConsequential': true,
        parameters: [path('objectType'), path('recordId', { type: 'integer' })],
        requestBody: { required: true, content: json(updateBody) },
        responses: responses(),
      },
      delete: {
        operationId: 'deleteUnifiedDataObject',
        summary: 'Delete one registered business_rw object with delete_allowed=true, optimistic concurrency and retained receipt/audit',
        'x-openai-isConsequential': true,
        parameters: [path('objectType'), path('recordId', { type: 'integer' })],
        requestBody: { required: true, content: json(deleteBody) },
        responses: responses(),
      },
    },
    '/v2/data/operations/{operationKey}': {
      get: {
        operationId: 'getUnifiedWriteOperationReceipt',
        summary: 'Read the persistent in-progress, failed or committed receipt for one write operation key',
        'x-openai-isConsequential': false,
        parameters: [path('operationKey', writeKey)],
        responses: responses(),
      },
    },
    '/v2/data/cockpit-overview': {
      get: { operationId: 'getUnifiedCockpitOverview', summary: 'Read complete Project OS cockpit facts', 'x-openai-isConsequential': false, parameters: [query('recent_limit', { type: 'integer', minimum: 1, maximum: 10 })], responses: responses() },
    },
    '/v2/data/projects/{project}/detail': {
      get: { operationId: 'getUnifiedProjectDetail', summary: 'Read one Project OS project and related facts', 'x-openai-isConsequential': false, parameters: [path('project'), query('include_software_engineering', { type: 'boolean' })], responses: responses() },
    },
    '/v2/data/domains/{domain}/workflow-status': {
      get: { operationId: 'getUnifiedDomainWorkflowStatus', summary: 'Read complete domain status facts', 'x-openai-isConsequential': false, parameters: [path('domain'), query('include_workflow_health', { type: 'boolean' })], responses: responses() },
    },
    '/v2/data/central/overview': {
      get: { operationId: 'getUnifiedCentralOverview', summary: 'Read complete central-platform overview facts', 'x-openai-isConsequential': false, parameters: [], responses: responses() },
    },
    '/v2/data/central/sections/{section}': {
      get: { operationId: 'getUnifiedCentralSectionDetail', summary: 'Read one central-platform section and relationships', 'x-openai-isConsequential': false, parameters: [path('section')], responses: responses() },
    },
    '/v2/data/central/projects/{project}': {
      get: { operationId: 'getUnifiedCentralProjectDetail', summary: 'Read one central-platform project and relationships', 'x-openai-isConsequential': false, parameters: [path('project')], responses: responses() },
    },
    '/v2/data/central/work-items/{workItem}': {
      get: { operationId: 'getUnifiedCentralWorkItemDetail', summary: 'Read one central work item and relationships', 'x-openai-isConsequential': false, parameters: [path('workItem')], responses: responses() },
    },
    '/v2/data/central/reference-rules': {
      get: { operationId: 'getUnifiedCentralReferenceRules', summary: 'Read central reference documents and global rules', 'x-openai-isConsequential': false, parameters: [query('section'), query('review_state', { type: 'string', enum: ['all', 'due', 'valid', 'needs_review', 'expired'] })], responses: responses() },
    },
  };
}

export const DATA_API_SCHEMAS = Object.freeze({ dataEnvelope, errorEnvelope });
