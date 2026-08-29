import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { NotificationDeliveryLedger } from '../scripts/lib/notification-delivery-ledger.mjs';

test('notification ledger persists pending, retry and delivered independently from business writes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'notification-ledger-'));
  const statePath = join(root, 'delivery.json');
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 7, 16, 4, tick++, 0));
  const ledger = new NotificationDeliveryLedger({ statePath, now });
  const identity = {
    deliveryId: 'notify.canonical.execute.001',
    targetThreadId: '6a8089e2-95a0-83ea-82b0-0905aa5f8e04',
    eventType: 'execution.completed',
    recordId: 501,
    businessOperationKey: 'canonical.execute.20260816.001',
    payload: { result: 'safe synthetic result', hidden: 'must-not-be-stored-verbatim' },
  };
  try {
    const prepared = await ledger.prepare(identity);
    assert.equal(prepared.delivery_status, 'pending');
    assert.equal(prepared.retry_decision, 'retry');
    assert.equal(prepared.attempt_count, 0);
    assert.equal((await ledger.prepare(identity)).replayed, true);
    await assert.rejects(
      () => ledger.prepare({ ...identity, payload: { result: 'different' } }),
      (error) => error.code === 'notification_delivery_conflict',
    );

    const firstAttempt = await ledger.beginAttempt({ deliveryId: identity.deliveryId });
    assert.equal(firstAttempt.attempt_count, 1);
    assert.equal(firstAttempt.retry_decision, 'wait');
    const failed = await ledger.recordFailure({
      deliveryId: identity.deliveryId, errorCode: 'injected_transport_failure', ambiguous: false,
    });
    assert.equal(failed.delivery_status, 'pending');
    assert.equal(failed.retry_decision, 'retry');
    assert.equal(failed.last_error, 'injected_transport_failure');

    const secondAttempt = await ledger.beginAttempt({ deliveryId: identity.deliveryId });
    assert.equal(secondAttempt.attempt_count, 2);
    const delivered = await ledger.markDelivered({
      deliveryId: identity.deliveryId, evidenceId: 'thread-message-visible-001',
    });
    assert.equal(delivered.delivery_status, 'delivered');
    assert.equal(delivered.retry_decision, 'none');
    assert.equal(delivered.last_error, null);
    assert.equal((await ledger.markDelivered({
      deliveryId: identity.deliveryId, evidenceId: 'thread-message-visible-001',
    })).replayed, true);
    assert.equal((await ledger.beginAttempt({ deliveryId: identity.deliveryId })).replayed, true);

    const disk = readFileSync(statePath, 'utf8');
    assert.equal(disk.includes('must-not-be-stored-verbatim'), false);
    assert.match(disk, /"payload_digest": "[a-f0-9]{64}"/);
    assert.equal(statSync(statePath).mode & 0o777, 0o600);
    assert.equal((await ledger.list()).length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('ambiguous delivery remains pending and requires read-before-retry decision', async () => {
  const root = mkdtempSync(join(tmpdir(), 'notification-ledger-ambiguous-'));
  const statePath = join(root, 'delivery.json');
  const ledger = new NotificationDeliveryLedger({ statePath });
  const input = {
    deliveryId: 'notify.canonical.ambiguous.001',
    targetThreadId: '6a8089e2-95a0-83ea-82b0-0905aa5f8e04',
    eventType: 'execution.completed',
    recordId: 502,
    businessOperationKey: 'canonical.execute.20260816.002',
    payload: { marker: 'DELIVERY_ID=notify.canonical.ambiguous.001' },
  };
  try {
    await ledger.prepare(input);
    await ledger.beginAttempt({ deliveryId: input.deliveryId });
    const ambiguous = await ledger.recordFailure({
      deliveryId: input.deliveryId, errorCode: 'send_result_unknown', ambiguous: true,
    });
    assert.equal(ambiguous.delivery_status, 'pending');
    assert.equal(ambiguous.retry_decision, 'wait');
    const recovered = await ledger.markDelivered({
      deliveryId: input.deliveryId, evidenceId: 'thread-readback-found-marker-001',
    });
    assert.equal(recovered.delivery_status, 'delivered');
    assert.equal(recovered.attempt_count, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
