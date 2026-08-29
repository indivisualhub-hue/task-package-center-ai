import { randomUUID } from 'node:crypto';

const MAX_RESPONSE_BYTES = 2_000_000;
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const ALLOWED_PATH = /^\/v2\/(?:data|ui)\/[A-Za-z0-9_./%-]+$/;

const safeEnvelope = (code, status, retryable, requestId) => ({
  error: {
    code,
    message: code.replace(/_/g, ' '),
    http_status: status,
    retryable,
    request_id: requestId,
  },
});

export class UnifiedApiError extends Error {
  constructor(payload, status) {
    const code = payload?.error?.code ?? 'api_request_failed';
    super(code);
    this.name = 'UnifiedApiError';
    this.code = code;
    this.status = status;
    this.payload = payload;
  }
}

function validErrorEnvelope(value, status) {
  const error = value?.error;
  return error
    && typeof error.code === 'string'
    && typeof error.message === 'string'
    && error.http_status === status
    && typeof error.retryable === 'boolean'
    && typeof error.request_id === 'string';
}

function validSuccessEnvelope(value) {
  return value
    && value.api_version === 'v2'
    && typeof value.service_version === 'string'
    && typeof value.registry_version === 'string'
    && typeof value.request_id === 'string'
    && typeof value.generated_at === 'string'
    && value.data
    && typeof value.data === 'object'
    && !Array.isArray(value.data);
}

export class UnifiedApiClient {
  constructor({
    baseUrl,
    apiKey,
    fetchImpl = fetch,
    timeoutMs = 3_000,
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
    if (!this.baseUrl || !this.apiKey) throw new Error('missing_unified_api_config');
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3) throw new Error('invalid_api_max_attempts');
  }

  async ready() {
    await this.get('/v2/data/manifest');
  }

  async get(path, query = {}) {
    if (!ALLOWED_PATH.test(path) || path.includes('..')) throw new Error('api_path_not_allowed');
    const url = new URL(path, this.baseUrl);
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      if (!/^[a-z][a-z0-9_]*$/.test(key) || !['string', 'number', 'boolean'].includes(typeof value)) throw new Error('api_query_not_allowed');
      url.searchParams.set(key, String(value));
    }
    const requestId = `mcp-${this.requestIdFactory()}`;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      let response;
      try {
        response = await this.fetchImpl(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
            'X-Request-ID': requestId,
          },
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
        if (!validSuccessEnvelope(payload)) throw new UnifiedApiError(safeEnvelope('api_invalid_response', 502, false, requestId), 502);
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
}

export const API_CLIENT_LIMITS = Object.freeze({ MAX_RESPONSE_BYTES, MAX_ATTEMPTS: 3 });
