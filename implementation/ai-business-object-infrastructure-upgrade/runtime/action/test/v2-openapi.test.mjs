import assert from 'node:assert/strict';
import test from 'node:test';
import { v2OpenApi } from '../worker/src/v2.mjs';
import { SERVICE_VERSION } from '../worker/src/version.mjs';

test('generic Action schema publishes parseable JSON responses for GPT Actions', () => {
  const schema = v2OpenApi('https://action.example.test');
  assert.equal(schema.info.version, SERVICE_VERSION);
  assert.equal(schema.paths['/v2/manifest'].get.operationId, 'getBusinessObjectManifest');
  assert.equal(schema.paths['/v2/manifest'].get.parameters[0].name, 'object_type');
  assert.equal(
    schema.paths['/v2/manifest'].get.responses[200].content['application/json'].schema
      .properties.objects.additionalProperties.properties.writable_fields.items.type,
    'string',
  );
  for (const path of Object.values(schema.paths)) {
    for (const operation of Object.values(path)) {
      for (const response of Object.values(operation.responses ?? {})) {
        assert.ok(response.content?.['application/json']?.schema, `${operation.operationId} response schema missing`);
      }
    }
  }
  assert.equal(schema.paths['/v2/objects/{objectType}/{recordId}'].delete.operationId, 'deleteBusinessObject');
  assert.deepEqual(schema.paths['/v2/objects/{objectType}/{recordId}'].delete.requestBody.content['application/json'].schema.required, ['operation_key', 'expected_updated_at']);
});
