const OBJECT_TYPE = /^[a-z][a-z0-9_]{0,99}$/;
// This is the unified API contract exactly: no MCP-specific first-character rule.
const OPERATION_KEY = /^[A-Za-z0-9._:-]{8,120}$/;
// These are transport/domain envelope limits, not field-schema promises. The
// unified API still applies its live manifest and NocoBase field constraints.
const MAX_WRITE_JSON_BYTES = 512 * 1024;
const MAX_BATCH_OPERATIONS = 100;

function fail(code, status = 400) {
  throw Object.assign(new Error(code), {
    code,
    status,
    payload: {
      error: {
        code,
        message: code.replace(/_/g, ' '),
        http_status: status,
        retryable: false,
        request_id: 'mcp-write-validation',
      },
    },
  });
}

function validObjectType(value) {
  if (typeof value !== 'string' || !OBJECT_TYPE.test(value)) fail('invalid_object_type');
  return value;
}

function validOperationKey(value) {
  if (typeof value !== 'string' || !OPERATION_KEY.test(value)) fail('invalid_operation_key');
  return value;
}

function validRecordId(value) {
  if (!Number.isSafeInteger(value) || value <= 0) fail('invalid_record_id');
  return value;
}

function validDateTime(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('invalid_expected_updated_at');
  return value;
}

function validWriteObject(value, code) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail(code);
  const keys = Object.keys(value);
  if (!keys.length || keys.some((key) => !/^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(key))) fail(code);
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_WRITE_JSON_BYTES) fail('write_payload_too_large', 413);
  return value;
}

export class WriteBridgeService {
  constructor(client) {
    this.client = client;
  }

  getWriteContract({ objectType = '' } = {}) {
    if (objectType !== '') validObjectType(objectType);
    return this.client.getWriteContract({ objectType });
  }

  createBusinessObject({ objectType, operationKey, values }) {
    return this.client.createBusinessObject({
      objectType: validObjectType(objectType),
      operationKey: validOperationKey(operationKey),
      values: validWriteObject(values, 'invalid_values'),
    });
  }

  updateBusinessObject({ objectType, recordId, operationKey, expectedUpdatedAt, changes }) {
    return this.client.updateBusinessObject({
      objectType: validObjectType(objectType),
      recordId: validRecordId(recordId),
      operationKey: validOperationKey(operationKey),
      expectedUpdatedAt: validDateTime(expectedUpdatedAt),
      changes: validWriteObject(changes, 'invalid_changes'),
    });
  }

  getWriteReceipt({ operationKey }) {
    return this.client.getWriteReceipt({ operationKey: validOperationKey(operationKey) });
  }

  deleteBusinessObject({ objectType, recordId, operationKey, expectedUpdatedAt }) {
    return this.client.deleteBusinessObject({
      objectType: validObjectType(objectType),
      recordId: validRecordId(recordId),
      operationKey: validOperationKey(operationKey),
      expectedUpdatedAt: validDateTime(expectedUpdatedAt),
    });
  }

  async executeSequentialBatch({ operations }) {
    if (!Array.isArray(operations) || operations.length < 1 || operations.length > MAX_BATCH_OPERATIONS) fail('invalid_batch_operations');
    const normalized = operations.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item) || Object.getPrototypeOf(item) !== Object.prototype) fail('invalid_batch_operation');
      const action = String(item.action ?? '');
      const operationKey = validOperationKey(item.operationKey);
      const objectType = validObjectType(item.objectType);
      if (action === 'create') return { action, operationKey, objectType, values: validWriteObject(item.values, 'invalid_values') };
      if (action === 'update') return {
        action, operationKey, objectType, recordId: validRecordId(item.recordId),
        expectedUpdatedAt: validDateTime(item.expectedUpdatedAt), changes: validWriteObject(item.changes, 'invalid_changes'),
      };
      if (action === 'delete') return {
        action, operationKey, objectType, recordId: validRecordId(item.recordId), expectedUpdatedAt: validDateTime(item.expectedUpdatedAt),
      };
      fail('invalid_batch_action');
    });
    if (new Set(normalized.map((item) => item.operationKey)).size !== normalized.length) fail('duplicate_batch_operation_key');

    const items = [];
    for (const operation of normalized) {
      try {
        const value = operation.action === 'create'
          ? await this.createBusinessObject(operation)
          : operation.action === 'update'
            ? await this.updateBusinessObject(operation)
            : await this.deleteBusinessObject(operation);
        items.push({ operation_key: operation.operationKey, action: operation.action, status: 'committed', receipt: value?.data?.receipt ?? null, value });
      } catch (error) {
        items.push({ operation_key: operation.operationKey, action: operation.action, status: 'error', error: error?.payload?.error ?? {
          code: typeof error?.code === 'string' ? error.code : 'write_failed', http_status: Number(error?.status) || 500, retryable: false,
        } });
      }
    }
    const committed = items.filter((item) => item.status === 'committed').length;
    return {
      operation: 'sequential_batch',
      summary: { total: items.length, committed, failed: items.length - committed, partial: committed > 0 && committed < items.length },
      items,
    };
  }
}

export const WRITE_BRIDGE_POLICY = Object.freeze({
  OBJECT_TYPE,
  OPERATION_KEY,
  MAX_WRITE_JSON_BYTES,
  MAX_BATCH_OPERATIONS,
});
