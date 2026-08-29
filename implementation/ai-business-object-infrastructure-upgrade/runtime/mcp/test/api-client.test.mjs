import assert from 'node:assert/strict';
import test from 'node:test';
import { API_CLIENT_LIMITS, UnifiedApiClient, UnifiedApiError } from '../src/api-client.mjs';

const success = (requestId = 'api-request') => ({
  api_version: 'v2', service_version: '0.4.2', registry_version: 'registry-v1', request_id: requestId,
  generated_at: '2026-08-16T00:00:00.000Z', data: { ok: true },
});
const failure = (code, status, retryable, requestId = 'api-request') => ({
  error: { code, message: code.replace(/_/g, ' '), http_status: status, retryable, request_id: requestId },
});
const response = (value, status) => new Response(typeof value === 'string' ? value : JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

test('GET retries only explicit retryable dependency failures and stops after three total attempts', async () => {
  let calls = 0;
  const client = new UnifiedApiClient({
    baseUrl: 'https://api.example.test', apiKey: 'test-key', sleep: async () => {}, requestIdFactory: () => 'retry-request',
    fetchImpl: async () => {
      calls += 1;
      return calls < 3 ? response(failure('upstream_unavailable', 503, true, 'mcp-retry-request'), 503) : response(success('mcp-retry-request'), 200);
    },
  });
  assert.equal((await client.get('/v2/data/manifest')).data.ok, true);
  assert.equal(calls, API_CLIENT_LIMITS.MAX_ATTEMPTS);

  calls = 0;
  const denied = new UnifiedApiClient({
    baseUrl: 'https://api.example.test', apiKey: 'test-key', sleep: async () => {}, requestIdFactory: () => 'denied-request',
    fetchImpl: async () => { calls += 1; return response(failure('forbidden', 403, false, 'mcp-denied-request'), 403); },
  });
  await assert.rejects(denied.get('/v2/data/manifest'), (error) => error instanceof UnifiedApiError && error.status === 403);
  assert.equal(calls, 1);
});

test('network exhaustion, invalid JSON, oversized responses and arbitrary URLs fail safely', async () => {
  let calls = 0;
  const network = new UnifiedApiClient({
    baseUrl: 'https://api.example.test', apiKey: 'test-key', sleep: async () => {}, requestIdFactory: () => 'network-request',
    fetchImpl: async () => { calls += 1; throw new Error('https://internal.example/secret stack'); },
  });
  await assert.rejects(network.get('/v2/data/manifest'), (error) => {
    assert.equal(error.payload.error.code, 'api_unavailable');
    assert.equal(JSON.stringify(error.payload).includes('internal.example'), false);
    return true;
  });
  assert.equal(calls, 3);

  const invalid = new UnifiedApiClient({ baseUrl: 'https://api.example.test', apiKey: 'test-key', fetchImpl: async () => response('<html>bad</html>', 200) });
  await assert.rejects(invalid.get('/v2/data/manifest'), (error) => error.payload.error.code === 'api_invalid_response');

  const oversized = new UnifiedApiClient({ baseUrl: 'https://api.example.test', apiKey: 'test-key', fetchImpl: async () => response('x'.repeat(API_CLIENT_LIMITS.MAX_RESPONSE_BYTES + 1), 200) });
  await assert.rejects(oversized.get('/v2/data/manifest'), (error) => error.payload.error.code === 'api_response_too_large');

  await assert.rejects(invalid.get('/api/users'), /api_path_not_allowed/);
  await assert.rejects(invalid.get('https://attacker.example/v2/data/manifest'), /api_path_not_allowed/);
});
