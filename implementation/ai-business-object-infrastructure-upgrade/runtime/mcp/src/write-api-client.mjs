import { randomUUID } from 'node:crypto';
import { UnifiedApiError } from './api-client.mjs';

const MAX_RESPONSE_BYTES = 2_000_000;
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const MANIFEST_PATH = '/v2/data/manifest';
const OBJECTS_PATH = '/v2/data/objects';
const OPERATIONS_PATH = '/v2/data/operations';
const encode = (value) => encodeURIComponent(String(value));

const safeEnvelope = (code, status, retryable, requestId) => ({
  error: {
    code,
    message: code.replace(/_/g, ' '),
    http_status: status,
    retryable,
    request_id: requestId,
  },
});

function validErrorEnvelope(value, status) {
  const error = value?.error;
  return error
    && typeof error.code === 'string'
    && typeof error.message === 'string'
    && error.http_status === status
    && typeof error.retryable === 'boolean'
    && typeof error.request_id === 'string';
}

function validWriteEnvelope(value) {
  const data = value?.data;
  return value
    && value.api_version === 'v2'
    && typeof value.service_version === 'string'
    && typeof value.registry_version === 'string'
    && typeof value.request_id === 'string'
    && typeof value.generated_at === 'string'
    && data?.verified === true
    && data?.receipt?.status === 'committed'
    && Number.isSafeInteger(Number(data?.record?.id))
    && Number(data.record.id) > 0
    && Number.isSafeInteger(Number(data?.audit?.id))
    && Number(data.audit.id) > 0;
}

function validDeleteEnvelope(value) {
  const data = value?.data;
  return value
    && value.api_version === 'v2'
    && typeof value.service_version === 'string'
    && typeof value.registry_version === 'string'
    && typeof value.request_id === 'string'
    && typeof value.generated_at === 'string'
    && data?.verified === true
    && data?.deleted === true
    && data?.receipt?.status === 'committed'
    && Number.isSafeInteger(Number(data?.audit?.id))
    && Number(data.audit.id) > 0;
}

function validExactEnvelope(value) {
  return value
    && value.api_version === 'v2'
    && typeof value.service_version === 'string'
    && typeof value.registry_version === 'string'
    && typeof value.request_id === 'string'
    && typeof value.generated_at === 'string'
    && Number.isSafeInteger(Number(value?.data?.record?.id))
    && Number(value.data.record.id) > 0;
}

function validManifestEnvelope(value) {
  const data = value?.data;
  return value
    && value.api_version === 'v2'
    && typeof value.service_version === 'string'
    && typeof value.registry_version === 'string'
    && typeof value.request_id === 'string'
    && typeof value.generated_at === 'string'
    && typeof data?.registry_version === 'string'
    && Number.isSafeInteger(data?.object_count)
    && data.object_count > 0
    && data.system_admin === false
    && data.objects && typeof data.objects === 'object' && !Array.isArray(data.objects);
}

function validReceiptEnvelope(value) {
  const data = value?.data;
  return value
    && value.api_version === 'v2'
    && typeof value.service_version === 'string'
    && typeof value.registry_version === 'string'
    && typeof value.request_id === 'string'
    && typeof value.generated_at === 'string'
    && typeof data?.operation_key === 'string'
    && ['in_progress', 'failed', 'committed', 'indeterminate'].includes(data.status)
    && typeof data.retryable === 'boolean';
}

export class UnifiedWriteApiClient {
  constructor({
    baseUrl,
    apiKey,
    fetchImpl = fetch,
    timeoutMs = 45_000,
    maxAttempts = 3,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    requestIdFactory = randomUUID,
  }) {
    this.baseUrl = String(baseUrl).replace(/\/$/, '');
    this.apiKey = String(apiKey);
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.maxAttempts = maxAttempts;
    this.sleep = sleep;
    this.requestIdFactory = requestIdFactory;
    if (!this.baseUrl || !this.apiKey) throw new Error('missing_unified_write_api_config');
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3) throw new Error('invalid_api_max_attempts');
  }

  async ready() {
    if (this.apiKey.length < 32) throw new Error('write_api_key_too_short');
  }

  async request({ method, path, body, validateSuccess }) {
    const requestId = `mcp-write-${this.requestIdFactory()}`;
    const url = new URL(path, this.baseUrl);
    const encodedBody = body === undefined ? undefined : JSON.stringify(body);

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      let response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
            ...(encodedBody === undefined ? {} : { 'Content-Type': 'application/json' }),
            'X-Request-ID': requestId,
          },
          ...(encodedBody === undefined ? {} : { body: encodedBody }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch {
        if (attempt < this.maxAttempts) {
          await this.sleep(25 * (2 ** (attempt - 1)));
          continue;
        }
        throw new UnifiedApiError(safeEnvelope('api_unavailable', 502, true, requestId), 502);
      }

      const text = await response.text();
      if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
        throw new UnifiedApiError(safeEnvelope('api_response_too_large', 502, false, requestId), 502);
      }
      let payload;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        throw new UnifiedApiError(safeEnvelope('api_invalid_response', 502, false, requestId), 502);
      }
      if (response.ok) {
        if (!validateSuccess(payload)) throw new UnifiedApiError(safeEnvelope('api_invalid_response', 502, false, requestId), 502);
        return payload;
      }
      if (!validErrorEnvelope(payload, response.status)) {
        throw new UnifiedApiError(safeEnvelope('api_invalid_response', 502, false, requestId), 502);
      }
      if (attempt < this.maxAttempts && RETRYABLE_STATUSES.has(response.status) && payload.error.retryable === true) {
        await this.sleep(25 * (2 ** (attempt - 1)));
        continue;
      }
      throw new UnifiedApiError(payload, response.status);
    }
    throw new UnifiedApiError(safeEnvelope('api_unavailable', 502, true, requestId), 502);
  }

  getWriteContract({ objectType = '' } = {}) {
    const suffix = objectType ? `?object_type=${encode(objectType)}` : '';
    return this.request({
      method: 'GET', path: `${MANIFEST_PATH}${suffix}`, validateSuccess: validManifestEnvelope,
    });
  }

  createBusinessObject({ objectType, operationKey, values }) {
    return this.request({
      method: 'POST',
      path: OBJECTS_PATH,
      body: {
        object_type: objectType,
        operation_key: operationKey,
        values,
      },
      validateSuccess: validWriteEnvelope,
    });
  }

  getBusinessObjectExact({ objectType, recordId }) {
    return this.request({
      method: 'GET',
      path: `${OBJECTS_PATH}/${encode(objectType)}/${recordId}`,
      validateSuccess: validExactEnvelope,
    });
  }

  updateBusinessObject({ objectType, recordId, operationKey, expectedUpdatedAt, changes }) {
    return this.request({
      method: 'PATCH',
      path: `${OBJECTS_PATH}/${encode(objectType)}/${recordId}`,
      body: {
        operation_key: operationKey,
        expected_updated_at: expectedUpdatedAt,
        changes,
      },
      validateSuccess: validWriteEnvelope,
    });
  }

  deleteBusinessObject({ objectType, recordId, operationKey, expectedUpdatedAt }) {
    return this.request({
      method: 'DELETE',
      path: `${OBJECTS_PATH}/${encode(objectType)}/${recordId}`,
      body: {
        operation_key: operationKey,
        expected_updated_at: expectedUpdatedAt,
      },
      validateSuccess: validDeleteEnvelope,
    });
  }

  getWriteReceipt({ operationKey }) {
    return this.request({
      method: 'GET',
      path: `${OPERATIONS_PATH}/${encode(operationKey)}`,
      validateSuccess: validReceiptEnvelope,
    });
  }
}

export const WRITE_API_CLIENT_LIMITS = Object.freeze({ MAX_RESPONSE_BYTES, MAX_ATTEMPTS: 3 });
