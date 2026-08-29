export function openApi(serverUrl) {
  const task = {
    type: 'object',
    properties: {
      id: { type: 'integer' }, title: { type: 'string' }, status: { type: 'string' }, priority: { type: 'string' },
      due_date: { type: ['string', 'null'] }, project_id: { type: 'integer' }, source_proposal_key: { type: ['string', 'null'] },
    },
  };
  return {
    openapi: '3.1.0',
    info: {
      title: 'NocoBase Project Task Controlled Action', version: '0.1.0',
      description: 'Exact Project/Task/Audit reads plus controlled Task create/update in isolated staging. No list or delete operations.',
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: { actionKey: { type: 'http', scheme: 'bearer' } },
      schemas: { Task: task },
    },
    security: [{ actionKey: [] }],
    paths: {
      '/v1/projects/{projectId}': {
        get: { operationId: 'getProjectExact', summary: 'Read one exact isolated-staging Project', parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'Exact Project' }, 404: { description: 'Not found' } } },
      },
      '/v1/audits/{auditId}': {
        get: { operationId: 'getTaskAuditExact', summary: 'Read one exact append-only Task audit record', parameters: [{ name: 'auditId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'Exact Task audit' }, 404: { description: 'Not found' } } },
      },
      '/v1/tasks': {
        post: {
          operationId: 'createTaskControlled', summary: 'Create one Task with exact readback, relation verification, and append-only audit',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['operation_key', 'project_id', 'title', 'status', 'priority'], properties: { operation_key: { type: 'string' }, project_id: { type: 'integer' }, title: { type: 'string' }, status: { type: 'string', enum: ['todo', 'doing', 'blocked'] }, priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] }, due_date: { type: ['string', 'null'], format: 'date' } } } } } },
          responses: { 200: { description: 'Verified Task and audit' }, 409: { description: 'Conflict or in-doubt write' } },
        },
      },
      '/v1/tasks/{taskId}': {
        get: { operationId: 'getTaskExact', summary: 'Read one exact isolated-staging Task', parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'Exact Task' } } },
        patch: {
          operationId: 'updateTaskControlled', summary: 'Update one Task without changing its Project; returns exact readback and append-only audit',
          parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'integer' } }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['operation_key', 'expected_project_id', 'changes'], properties: { operation_key: { type: 'string' }, expected_project_id: { type: 'integer' }, changes: { type: 'object', additionalProperties: false, properties: { title: { type: 'string' }, status: { type: 'string', enum: ['todo', 'doing', 'blocked'] }, priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] }, due_date: { type: ['string', 'null'], format: 'date' } } } } } } } },
          responses: { 200: { description: 'Verified updated Task and audit' }, 409: { description: 'Project relation mismatch or operation conflict' } },
        },
      },
    },
  };
}
