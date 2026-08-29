import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const U57_TARGET_NAME = '[U5_SYNTH][AUTO_CLEAN][U5-7] lifecycle 20260816-001';
export const U57_OBJECT_TYPE = 'acceptance_dynamic_objects';
export const U57_PHASES = Object.freeze({
  v1: {
    operationKey: 'u5.7.codex.execute.v1.20260816.001',
    requiredStatus: 'draft',
    requiredMarker: 'phase=requested',
    appliedMarker: 'phase=executed_v1',
  },
  v2: {
    operationKey: 'u5.7.codex.execute.v2.20260816.001',
    requiredStatus: 'active',
    requiredMarker: 'phase=rework_requested',
    appliedMarker: 'phase=executed_v2',
  },
});

export function buildTransition(record, phase) {
  const contract = U57_PHASES[phase];
  if (!contract) throw new Error('invalid_phase');
  if (record?.name !== U57_TARGET_NAME) throw new Error('target_name_mismatch');
  const combined = `${record.details ?? ''}\n${record.business_note ?? ''}`;
  if (combined.includes(contract.appliedMarker)) return { result: 'ALREADY_APPLIED', phase };
  if (record.status !== contract.requiredStatus) throw new Error(`phase_${phase}_status_mismatch`);
  if (!combined.includes(contract.requiredMarker)) throw new Error(`phase_${phase}_marker_missing`);

  const answer = 17 * 19;
  assert.equal(answer, 323);
  if (phase === 'v1') {
    return {
      result: 'UPDATE_REQUIRED',
      phase,
      operationKey: contract.operationKey,
      expectedUpdatedAt: record.updatedAt,
      changes: {
        status: 'active',
        details: '[U5_SYNTH][U5-7] phase=executed_v1; answer=323; evidence=17*20-17=340-17=323; limitation=single_method_only',
        business_note: '[U5_SYNTH][U5-7] notify=ChatGPT03; review=pending; next=read_and_request_second_method',
      },
    };
  }
  return {
    result: 'UPDATE_REQUIRED',
    phase,
    operationKey: contract.operationKey,
    expectedUpdatedAt: record.updatedAt,
    changes: {
      status: 'active',
      details: '[U5_SYNTH][U5-7] phase=executed_v2; answer=323; evidence_1=17*20-17=340-17=323; evidence_2=19*10+19*7=190+133=323; rework_satisfied=true',
      business_note: '[U5_SYNTH][U5-7] notify=ChatGPT03; review=pending_final; rework=second_independent_method_added',
    },
  };
}

function keychain(account) {
  return execFileSync('security', [
    'find-generic-password', '-s', 'com.indivisual.nocobase.chatgpt-action-rw.20260813',
    '-a', account, '-w',
  ], { encoding: 'utf8' }).trim();
}

function curlJson({ method = 'GET', url, key, body }) {
  const args = [
    '--silent', '--show-error', '--max-time', '45', '--proxy', 'http://127.0.0.1:6789',
    '--request', method,
    '--header', 'Accept: application/json',
    '--header', `Authorization: Bearer ${key}`,
    ...(body === undefined ? [] : ['--header', 'Content-Type: application/json', '--data-binary', JSON.stringify(body)]),
    '--write-out', '\n%{http_code}', url,
  ];
  const output = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 4_000_000 });
  const split = output.lastIndexOf('\n');
  const status = Number(output.slice(split + 1));
  const payload = JSON.parse(output.slice(0, split));
  if (status < 200 || status >= 300) {
    const error = new Error(payload?.error?.code ?? `http_${status}`);
    error.status = status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

export function runCli(phase) {
  if (!U57_PHASES[phase]) throw new Error('usage: u5-7-synthetic-executor.mjs --phase v1|v2');
  const base = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
  const listUrl = new URL('/v2/data/objects', base);
  listUrl.searchParams.set('object_type', U57_OBJECT_TYPE);
  listUrl.searchParams.set('filters_json', JSON.stringify({ name: U57_TARGET_NAME }));
  listUrl.searchParams.set('page', '1');
  listUrl.searchParams.set('page_size', '20');
  const listed = curlJson({ url: listUrl.toString(), key: keychain('unified_api_read_key') });
  const items = listed?.data?.items;
  assert.ok(Array.isArray(items), 'invalid_list_response');
  if (items.length === 0) return { result: 'NO_TARGET', phase, writes: 0 };
  assert.equal(items.length, 1, 'target_count_mismatch');
  const record = items[0];
  const transition = buildTransition(record, phase);
  if (transition.result === 'ALREADY_APPLIED') {
    return { ...transition, record: { id: record.id, status: record.status, updatedAt: record.updatedAt }, writes: 0 };
  }
  const updated = curlJson({
    method: 'PATCH',
    url: `${base}/v2/data/objects/${U57_OBJECT_TYPE}/${record.id}`,
    key: keychain('action_api_key'),
    body: {
      operation_key: transition.operationKey,
      expected_updated_at: transition.expectedUpdatedAt,
      changes: transition.changes,
    },
  });
  assert.equal(updated?.data?.verified, true);
  assert.equal(updated?.data?.receipt?.status, 'committed');
  assert.equal(Number(updated?.data?.record?.id), Number(record.id));
  return {
    result: 'PASS',
    phase,
    operation_key: transition.operationKey,
    request_id: updated.request_id,
    record: updated.data.record,
    audit: updated.data.audit,
    receipt: updated.data.receipt,
    replayed: updated.data.replayed,
    writes: updated.data.replayed ? 0 : 1,
    production_touched: false,
  };
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const phaseIndex = process.argv.indexOf('--phase');
  const output = runCli(phaseIndex >= 0 ? process.argv[phaseIndex + 1] : '');
  console.log(JSON.stringify(output, null, 2));
}
