import { DATA_API_SCHEMAS } from './data-openapi.mjs';

const json = (schema) => ({ 'application/json': { schema } });
const responses = () => ({
  200: { description: 'Safe frontend-view facts', content: json(DATA_API_SCHEMAS.dataEnvelope) },
  400: { description: 'Invalid request', content: json(DATA_API_SCHEMAS.errorEnvelope) },
  401: { description: 'Unauthorized', content: json(DATA_API_SCHEMAS.errorEnvelope) },
  404: { description: 'Page not exposed', content: json(DATA_API_SCHEMAS.errorEnvelope) },
  405: { description: 'Operation not allowed', content: json(DATA_API_SCHEMAS.errorEnvelope) },
  502: { description: 'UI source unavailable', content: json(DATA_API_SCHEMAS.errorEnvelope) },
});

export function uiApiPaths() {
  return {
    '/v2/ui/pages': {
      get: {
        operationId: 'listUnifiedFrontendPages',
        summary: 'List approved frontend pages and current view versions',
        'x-openai-isConsequential': false,
        parameters: [],
        responses: responses(),
      },
    },
    '/v2/ui/pages/{pageKey}': {
      get: {
        operationId: 'getUnifiedFrontendPageContract',
        summary: 'Read one safe frontend-page semantic contract',
        'x-openai-isConsequential': false,
        parameters: [{ name: 'pageKey', in: 'path', required: true, schema: { type: 'string' } }],
        responses: responses(),
      },
    },
    '/v2/ui/placements/{objectType}/{recordId}': {
      get: {
        operationId: 'getUnifiedBusinessObjectPlacement',
        summary: 'Resolve one exact business record to only verifiable approved frontend placement facts',
        'x-openai-isConsequential': false,
        parameters: [
          { name: 'objectType', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'recordId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
        ],
        responses: responses(),
      },
    },
  };
}
