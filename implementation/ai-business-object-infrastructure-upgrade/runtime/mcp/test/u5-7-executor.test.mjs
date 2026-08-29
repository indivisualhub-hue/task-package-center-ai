import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTransition, U57_TARGET_NAME } from '../scripts/u5-7-synthetic-executor.mjs';

const base = {
  id: 501,
  name: U57_TARGET_NAME,
  status: 'draft',
  details: '[U5_SYNTH][U5-7] phase=requested; expected=323',
  business_note: '[U5_SYNTH][U5-7] gate=awaiting_codex_auto_wake',
  updatedAt: '2026-08-16T03:00:00.000Z',
};

test('U5-7 v1 computes the exact answer and leaves a real reviewable limitation', () => {
  const transition = buildTransition(base, 'v1');
  assert.equal(transition.result, 'UPDATE_REQUIRED');
  assert.equal(transition.changes.status, 'active');
  assert.match(transition.changes.details, /answer=323/);
  assert.match(transition.changes.details, /limitation=single_method_only/);
  assert.equal(transition.expectedUpdatedAt, base.updatedAt);
});

test('U5-7 v2 requires a real rework marker and adds a second independent method', () => {
  const record = {
    ...base,
    status: 'active',
    details: '[U5_SYNTH][U5-7] phase=rework_requested; request=add_second_independent_method',
    updatedAt: '2026-08-16T03:01:00.000Z',
  };
  const transition = buildTransition(record, 'v2');
  assert.equal(transition.result, 'UPDATE_REQUIRED');
  assert.match(transition.changes.details, /evidence_1=/);
  assert.match(transition.changes.details, /evidence_2=/);
  assert.match(transition.changes.details, /rework_satisfied=true/);
});

test('U5-7 executor fails closed for wrong target, wrong status, or missing rework marker', () => {
  assert.throws(() => buildTransition({ ...base, name: 'other' }, 'v1'), /target_name_mismatch/);
  assert.throws(() => buildTransition({ ...base, status: 'active' }, 'v1'), /phase_v1_status_mismatch/);
  assert.throws(() => buildTransition({ ...base, status: 'active' }, 'v2'), /phase_v2_marker_missing/);
});

test('U5-7 executor recognizes an already applied phase without another write', () => {
  const already = buildTransition({
    ...base,
    status: 'active',
    details: '[U5_SYNTH][U5-7] phase=executed_v1; answer=323',
  }, 'v1');
  assert.deepEqual(already, { result: 'ALREADY_APPLIED', phase: 'v1' });
});
