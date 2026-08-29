import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';

const LEDGER_VERSION = 1;
const DELIVERY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,159}$/;
const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,159}$/;
const EVENT_TYPE = /^[a-z][a-z0-9._:-]{2,79}$/;
const OPERATION_KEY = /^[a-z0-9][A-Za-z0-9._:-]{7,119}$/;
const ERROR_CODE = /^[a-z0-9][a-z0-9._:-]{1,119}$/;
const EVIDENCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{3,199}$/;

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

function iso(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) fail('invalid_ledger_clock');
  return date.toISOString();
}

function positiveRecordId(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) fail('invalid_notification_record_id');
  return number;
}

function assertShape(value, regex, code) {
  if (typeof value !== 'string' || !regex.test(value)) fail(code);
  return value;
}

function validateState(value) {
  if (!value || value.version !== LEDGER_VERSION || !value.deliveries || typeof value.deliveries !== 'object' || Array.isArray(value.deliveries)) {
    fail('invalid_notification_ledger');
  }
  return value;
}

export class NotificationDeliveryLedger {
  constructor({ statePath, now = () => new Date(), lockTimeoutMs = 2_000, staleLockMs = 30_000 }) {
    if (!isAbsolute(statePath)) fail('notification_ledger_path_must_be_absolute');
    this.statePath = statePath;
    this.lockPath = `${statePath}.lock`;
    this.now = now;
    this.lockTimeoutMs = lockTimeoutMs;
    this.staleLockMs = staleLockMs;
  }

  async readState() {
    try {
      return validateState(JSON.parse(await readFile(this.statePath, 'utf8')));
    } catch (error) {
      if (error?.code === 'ENOENT') return { version: LEDGER_VERSION, deliveries: {} };
      if (error?.code) throw error;
      fail('invalid_notification_ledger');
    }
  }

  async acquireLock() {
    await mkdir(dirname(this.statePath), { recursive: true, mode: 0o700 });
    const started = Date.now();
    while (true) {
      try {
        await mkdir(this.lockPath, { mode: 0o700 });
        return;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
        try {
          const lock = await stat(this.lockPath);
          if (Date.now() - lock.mtimeMs > this.staleLockMs) {
            await rm(this.lockPath, { recursive: true, force: true });
            continue;
          }
        } catch (statError) {
          if (statError?.code === 'ENOENT') continue;
          throw statError;
        }
        if (Date.now() - started >= this.lockTimeoutMs) fail('notification_ledger_lock_timeout');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
  }

  async writeState(state) {
    const temporary = `${this.statePath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await rename(temporary, this.statePath);
  }

  async mutate(callback) {
    await this.acquireLock();
    try {
      const state = await this.readState();
      const result = await callback(state);
      await this.writeState(state);
      return result;
    } finally {
      await rm(this.lockPath, { recursive: true, force: true });
    }
  }

  async prepare({ deliveryId, targetThreadId, eventType, recordId, businessOperationKey, payload }) {
    assertShape(deliveryId, DELIVERY_ID, 'invalid_delivery_id');
    assertShape(targetThreadId, THREAD_ID, 'invalid_target_thread_id');
    assertShape(eventType, EVENT_TYPE, 'invalid_notification_event_type');
    assertShape(businessOperationKey, OPERATION_KEY, 'invalid_business_operation_key');
    const numericRecordId = positiveRecordId(recordId);
    if (payload === undefined) fail('notification_payload_required');
    const payloadDigest = digest(payload);
    return this.mutate((state) => {
      const existing = state.deliveries[deliveryId];
      if (existing) {
        const sameIdentity = existing.target_thread_id === targetThreadId
          && existing.event_type === eventType
          && existing.record_id === numericRecordId
          && existing.business_operation_key === businessOperationKey
          && existing.payload_digest === payloadDigest;
        if (!sameIdentity) fail('notification_delivery_conflict');
        return { ...existing, replayed: true };
      }
      const at = iso(this.now());
      const created = {
        delivery_id: deliveryId,
        target_thread_id: targetThreadId,
        event_type: eventType,
        record_id: numericRecordId,
        business_operation_key: businessOperationKey,
        payload_digest: payloadDigest,
        delivery_status: 'pending',
        retry_decision: 'retry',
        attempt_count: 0,
        last_error: null,
        created_at: at,
        updated_at: at,
        delivered_at: null,
        delivery_evidence_id: null,
      };
      state.deliveries[deliveryId] = created;
      return { ...created, replayed: false };
    });
  }

  async beginAttempt({ deliveryId }) {
    assertShape(deliveryId, DELIVERY_ID, 'invalid_delivery_id');
    return this.mutate((state) => {
      const existing = state.deliveries[deliveryId];
      if (!existing) fail('notification_delivery_not_found');
      if (existing.delivery_status === 'delivered') return { ...existing, replayed: true };
      existing.attempt_count += 1;
      existing.retry_decision = 'wait';
      existing.last_error = null;
      existing.updated_at = iso(this.now());
      return { ...existing, replayed: false };
    });
  }

  async recordFailure({ deliveryId, errorCode, ambiguous = false }) {
    assertShape(deliveryId, DELIVERY_ID, 'invalid_delivery_id');
    assertShape(errorCode, ERROR_CODE, 'invalid_notification_error_code');
    return this.mutate((state) => {
      const existing = state.deliveries[deliveryId];
      if (!existing) fail('notification_delivery_not_found');
      if (existing.delivery_status === 'delivered') fail('notification_already_delivered');
      existing.delivery_status = 'pending';
      existing.retry_decision = ambiguous ? 'wait' : 'retry';
      existing.last_error = errorCode;
      existing.updated_at = iso(this.now());
      return { ...existing, replayed: false };
    });
  }

  async markDelivered({ deliveryId, evidenceId }) {
    assertShape(deliveryId, DELIVERY_ID, 'invalid_delivery_id');
    assertShape(evidenceId, EVIDENCE_ID, 'invalid_delivery_evidence_id');
    return this.mutate((state) => {
      const existing = state.deliveries[deliveryId];
      if (!existing) fail('notification_delivery_not_found');
      if (existing.delivery_status === 'delivered') {
        if (existing.delivery_evidence_id !== evidenceId) fail('notification_delivery_evidence_conflict');
        return { ...existing, replayed: true };
      }
      const at = iso(this.now());
      existing.delivery_status = 'delivered';
      existing.retry_decision = 'none';
      existing.last_error = null;
      existing.updated_at = at;
      existing.delivered_at = at;
      existing.delivery_evidence_id = evidenceId;
      return { ...existing, replayed: false };
    });
  }

  async get({ deliveryId }) {
    assertShape(deliveryId, DELIVERY_ID, 'invalid_delivery_id');
    const state = await this.readState();
    const existing = state.deliveries[deliveryId];
    if (!existing) fail('notification_delivery_not_found');
    return { ...existing };
  }

  async list() {
    const state = await this.readState();
    return Object.values(state.deliveries).map((item) => ({ ...item }));
  }
}

export const NOTIFICATION_LEDGER_CONTRACT = Object.freeze({
  LEDGER_VERSION,
  statuses: ['pending', 'delivered'],
  retryDecisions: ['retry', 'wait', 'none'],
});
