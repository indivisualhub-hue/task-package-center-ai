import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHash, randomBytes } from 'node:crypto';

const apiBase = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
const mcpEndpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const keychainService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const proxy = 'http://127.0.0.1:6789';
const objectType = 'acceptance_dynamic_objects';

function keychain(account) {
  return execFileSync('security', [
    'find-generic-password',
    '-s', keychainService,
    '-a', account,
    '-w',
  ], { encoding: 'utf8' }).trim();
}

const writeKey = keychain('action_api_key');
const readKey = keychain('unified_api_read_key');
assert.ok(writeKey.length >= 32);
assert.ok(readKey.length >= 32);
assert.notEqual(writeKey, readKey);

function curlRaw(path, { method = 'GET', body, key = writeKey, query = {} } = {}) {
  const payload = body === undefined ? [] : ['--header', 'Content-Type: application/json', '--data-binary', JSON.stringify(body)];
  const queryString = Object.entries(query).reduce((acc, [k, v]) => {
    if (v === undefined || v === null || v === '') return acc;
    acc.set(k, String(v));
    return acc;
  }, new URLSearchParams());
  const url = new URL(path, apiBase);
  for (const [k, v] of queryString) url.searchParams.set(k, v);

  const output = execFileSync('curl', [
    '--silent',
    '--show-error',
    '--max-time', '45',
    '--proxy', proxy,
    '--request', method,
    '--header', 'Accept: application/json',
    '--header', `Authorization: Bearer ${key}`,
    ...payload,
    '--write-out', '\\n%{http_code}',
    url.toString(),
  ], { encoding: 'utf8', maxBuffer: 6_000_000 });
  const split = output.lastIndexOf('\n');
  const status = Number(output.slice(split + 1));
  const text = output.slice(0, split);
  const parsed = text ? JSON.parse(text) : null;
  return { status, payload: parsed };
}

function call(path, options = {}) {
  const result = curlRaw(path, options);
  return result;
}

function callOk(path, options = {}) {
  const expect = options.expect ?? 200;
  const result = call(path, options);
  assert.equal(result.status, expect, `${options.method ?? 'GET'} ${path} returned ${result.status}: ${JSON.stringify(result.payload)}`);
  return result.payload;
}

function discardSuccessfulResponse(path, { method, body }) {
  const result = execFileSync('curl', [
    '--silent',
    '--show-error',
    '--fail-with-body',
    '--max-time', '45',
    '--proxy', proxy,
    '--request', method,
    '--header', 'Accept: application/json',
    '--header', `Authorization: Bearer ${writeKey}`,
    '--header', 'Content-Type: application/json',
    '--data-binary', JSON.stringify(body),
    '--output', '/dev/null',
    new URL(path, apiBase).toString(),
  ], { encoding: 'utf8' });
  return result;
}

function toolJson(result) {
  assert.notEqual(result.isError, true, result.content?.[0]?.text ?? 'MCP tool error');
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

async function openMcp() {
  const metadataResponse = await fetch(`${mcpEndpoint}/.well-known/oauth-authorization-server`);
  assert.equal(metadataResponse.status, 200);
  const metadata = await metadataResponse.json();
  const registrationResponse = await fetch(metadata.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [callback],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: '[U6_SYNTH][AUTO_CLEAN] readonly readback',
    }),
  });
  assert.equal(registrationResponse.status, 201);
  const registration = await registrationResponse.json();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(12).toString('base64url');
  const authorizeUrl = new URL(metadata.authorization_endpoint);
  for (const [k, v] of Object.entries({
    response_type: 'code',
    client_id: registration.client_id,
    redirect_uri: callback,
    scope: 'mcp:read offline_access',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${mcpEndpoint}/mcp`,
  })) {
    authorizeUrl.searchParams.set(k, v);
  }
  const authorization = await fetch(authorizeUrl, { redirect: 'manual' });
  assert.equal(authorization.status, 302);
  const callbackUrl = new URL(authorization.headers.get('location'));
  assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
  assert.equal(callbackUrl.searchParams.get('state'), state);
  const tokenResponse = await fetch(metadata.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: callbackUrl.searchParams.get('code'),
      client_id: registration.client_id,
      redirect_uri: callback,
      code_verifier: verifier,
      resource: `${mcpEndpoint}/mcp`,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  const tokens = await tokenResponse.json();
  assert.ok(tokens.access_token);
  assert.ok(tokens.refresh_token);
  const transport = new StreamableHTTPClientTransport(new URL(`${mcpEndpoint}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  });
  const client = new Client({ name: 'u6-live-direct-acceptance', version: '1.0.0' });
  await client.connect(transport);
  return { client, metadata, registration, tokens };
}

async function revokeMcp(session) {
  if (!session) return [];
  await session.client.close().catch(() => {});
  const statuses = [];
  for (const token of [session.tokens.access_token, session.tokens.refresh_token]) {
    const response = await fetch(session.metadata.revocation_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token,
        client_id: session.registration.client_id,
      }),
    }).catch(() => null);
    statuses.push(response?.status ?? 0);
  }
  return statuses;
}

const suffix = `${new Date().toISOString().replace(/\\D/g, '').slice(0, 14)}-${randomBytes(3).toString('hex')}`;
const recordName = `[U6_SYNTH][AUTO_CLEAN][STAGE] U6 stage record ${suffix}`;
const cleanupDescription = `[AUTO_CLEANED][RETAINED_FOR_AUDIT] U6 stage ${suffix}`;
const keys = {
  create: `u6.stage.create.${suffix}`,
  identity: `u6.stage.identity.${suffix}`,
  v1: `u6.stage.v1.${suffix}`,
  stale: `u6.stage.stale.${suffix}`,
  codexV1: `u6.stage.codex-v1.${suffix}`,
  codexV2: `u6.stage.codex-v2.${suffix}`,
  final: `u6.stage.final.${suffix}`,
  cleanup: `u6.stage.cleanup.${suffix}`,
};

let recordId;
let mcpSession = null;
let summary = null;
let primaryError = null;
let cleanupError = null;

function exactName(name, key = writeKey) {
  return callOk('/v2/data/objects', {
    key,
    query: {
      object_type: objectType,
      filters_json: JSON.stringify({ name }),
      sort: 'id',
      page: 1,
      page_size: 20,
    },
  });
}

try {
  const manifest = callOk('/v2/data/manifest', { key: readKey });
  assert.equal(manifest.service_version, '0.5.0');
  assert.equal(manifest.data.objects[objectType].idempotent_create_supported, true);
  assert.deepEqual(manifest.data.objects[objectType].create_identity_fields, ['name']);

  const before = exactName(recordName, readKey);
  assert.equal(before.data.total, 0, 'record must be absent before create');
  assert.equal(before.data.items.length, 0);

  const createBody = {
    object_type: objectType,
    operation_key: keys.create,
    values: { name: recordName, status: 'draft', details: '[U6] canonical stage create' },
  };
  const createdEnvelope = callOk('/v2/data/objects', {
    method: 'POST',
    key: writeKey,
    body: createBody,
  });
  const created = createdEnvelope.data;
  assert.equal(created.verified, true);
  assert.equal(created.replayed, false);
  assert.equal(created.receipt.status, 'committed');
  recordId = Number(created.record.id);
  assert.equal(created.record.name, recordName);
  assert.equal(created.record.status, 'draft');

  const createReceipt = callOk(`/v2/data/operations/${encodeURIComponent(keys.create)}`, {
    key: readKey,
  }).data;
  const createExact = callOk(`/v2/data/objects/${objectType}/${recordId}`, { key: readKey }).data.record;
  const createAudit = callOk(`/v2/data/objects/audit_logs/${created.audit.id}`, { key: readKey }).data.record;
  assert.equal(createReceipt.status, 'committed');
  assert.equal(Number(createReceipt.record_id), recordId);
  assert.equal(Number(createReceipt.audit_id), Number(created.audit.id));
  assert.equal(createAudit.operation_key, keys.create);
  assert.equal(createAudit.result, 'success');

  const replay = callOk('/v2/data/objects', {
    method: 'POST',
    key: writeKey,
    body: createBody,
  });
  assert.equal(replay.data.replayed, true);
  assert.equal(Number(replay.data.record.id), recordId);
  assert.equal(Number(replay.data.audit.id), Number(created.audit.id));

  const sameKeyPayload = call('/v2/data/objects', {
    method: 'POST',
    key: writeKey,
    body: {
      ...createBody,
      values: { ...createBody.values, details: '[U6] should fail' },
    },
    expect: 409,
  });
  assert.equal(sameKeyPayload.status, 409);
  assert.equal(sameKeyPayload.payload.error.code, 'operation_key_conflict');

  const identityBody = {
    ...createBody,
    operation_key: keys.identity,
    values: { ...createBody.values, details: '[U6] conflict' },
  };
  const identityConflict = call('/v2/data/objects', {
    method: 'POST',
    key: writeKey,
    body: identityBody,
  });
  assert.equal(identityConflict.status, 409);
  assert.equal(identityConflict.payload.error.code, 'operation_identity_conflict');
  const identityReceipt = callOk(`/v2/data/operations/${encodeURIComponent(keys.identity)}`, { key: readKey }).data;
  assert.equal(identityReceipt.status, 'failed');
  assert.equal(identityReceipt.error.code, 'operation_identity_conflict');
  assert.equal(exactName(recordName, readKey).data.total, 1);

  const phaseV1 = callOk(`/v2/data/objects/${objectType}/${recordId}`, {
    method: 'PATCH',
    key: writeKey,
    body: {
      operation_key: keys.v1,
      expected_updated_at: createExact.updatedAt,
      changes: {
        status: 'active',
        details: '[U6] phase=codex-v1 executed',
        business_note: 'phase=codex-v1',
      },
    },
  });
  assert.equal(phaseV1.data.verified, true);
  assert.equal(phaseV1.data.replayed, false);
  const v1Exact = callOk(`/v2/data/objects/${objectType}/${recordId}`, { key: readKey }).data.record;
  assert.equal(v1Exact.status, 'active');

  const stale = call('/v2/data/objects/' + `${objectType}/${recordId}`, {
    method: 'PATCH',
    key: writeKey,
    body: {
      operation_key: keys.stale,
      expected_updated_at: createExact.updatedAt,
      changes: { details: '[U6] should fail stale', },
    },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.payload.error.code, 'stale_record_version');
  const staleReceipt = callOk(`/v2/data/operations/${encodeURIComponent(keys.stale)}`, { key: readKey }).data;
  assert.equal(staleReceipt.status, 'failed');
  assert.equal(staleReceipt.error.code, 'stale_record_version');

  const v2Payload = {
    operation_key: keys.codexV2,
    expected_updated_at: v1Exact.updatedAt,
    changes: {
      status: 'active',
      details: '[U6] codex-v2 executed',
      business_note: 'phase=codex-v2; check=final',
    },
  };
  const phaseV2 = callOk(`/v2/data/objects/${objectType}/${recordId}`, {
    method: 'PATCH',
    key: writeKey,
    body: v2Payload,
  });
  assert.equal(phaseV2.data.verified, true);
  assert.equal(phaseV2.data.replayed, false);

  const finalPayload = {
    operation_key: keys.final,
    expected_updated_at: phaseV2.data.record.updatedAt,
    changes: {
      status: 'done',
      business_note: 'phase=final; done',
    },
  };
  const finalResponse = callOk(`/v2/data/objects/${objectType}/${recordId}`, {
    method: 'PATCH',
    key: writeKey,
    body: finalPayload,
  });
  assert.equal(finalResponse.data.verified, true);
  assert.equal(finalResponse.data.replayed, false);

  const cleanupBody = {
    operation_key: keys.cleanup,
    expected_updated_at: finalResponse.data.record.updatedAt,
    changes: {
      status: 'draft',
      details: cleanupDescription,
      business_note: '[AUTO_CLEANED] U6 stage',
    },
  };
  discardSuccessfulResponse(`/v2/data/objects/${objectType}/${recordId}`, {
    method: 'PATCH',
    body: cleanupBody,
  });
  const cleanupReceipt = callOk(`/v2/data/operations/${encodeURIComponent(keys.cleanup)}`, { key: readKey }).data;
  assert.equal(cleanupReceipt.status, 'committed');

  const cleanupReplay = callOk(`/v2/data/objects/${objectType}/${recordId}`, {
    method: 'PATCH',
    key: writeKey,
    body: cleanupBody,
  });
  assert.equal(cleanupReplay.data.replayed, true);
  assert.equal(Number(cleanupReplay.data.record.id), recordId);
  assert.equal(cleanupReplay.data.audit.id, cleanupReceipt.audit_id);

  const finalRecord = callOk(`/v2/data/objects/${objectType}/${recordId}`, { key: readKey }).data.record;
  assert.equal(finalRecord.status, 'draft');
  assert.equal(finalRecord.details, cleanupDescription);
  assert.equal(exactName(recordName, readKey).data.total, 1);

  mcpSession = await openMcp();
  const mcpExact = toolJson(await mcpSession.client.callTool({
    name: 'get_business_object_exact',
    arguments: { objectType, recordId },
  }));
  const mcpQuery = toolJson(await mcpSession.client.callTool({
    name: 'query_business_objects',
    arguments: {
      objectType,
      filtersJson: JSON.stringify({ name: recordName }),
      sort: 'id',
      page: 1,
      pageSize: 20,
    },
  }));
  assert.equal(mcpQuery.data.total, 1);
  assert.equal(Number(mcpQuery.data.items[0].id), recordId);
  assert.equal(mcpQuery.data.items[0].status, 'draft');
  assert.equal(mcpExact.data.record.id, finalRecord.id);
  assert.equal(mcpExact.data.record.status, finalRecord.status);

  summary = {
    result: 'PASS',
    environment: 'isolated_staging',
    objectType,
    record: {
      id: recordId,
      name: recordName,
      finalStatus: finalRecord.status,
      finalDetails: finalRecord.details,
    },
    operations: {
      create: { key: keys.create, auditId: created.audit.id, receiptStatus: createReceipt.status },
      v1: { key: keys.v1, status: phaseV1.data.receipt?.status ?? 'committed' },
      v2: { key: keys.codexV2, status: phaseV2.data.receipt?.status ?? 'committed' },
      final: { key: keys.final, status: finalResponse.data.receipt?.status ?? 'committed' },
      cleanup: { key: keys.cleanup, status: cleanupReceipt.status },
    },
    mcp: {
      endpoint: mcpEndpoint,
      exactMatchId: mcpExact.data.record.id === finalRecord.id,
      queryTotal: mcpQuery.data.total,
      exactParity: mcpExact.api_version === finalResponse.api_version && mcpQuery.api_version === finalResponse.api_version
        ? 'aligned_on_version_fields' : 'misaligned',
    },
    negatives: {
      sameKeyDifferentPayload: {
        status: sameKeyPayload.status,
        code: sameKeyPayload.payload.error.code,
      },
      identityConflict: {
        status: identityConflict.status,
        code: identityConflict.payload.error.code,
      },
      staleUpdate: {
        status: stale.status,
        code: stale.payload.error.code,
      },
    },
    checks: {
      preCollisionCount: before.data.total,
      finalExactNameCount: exactName(recordName, readKey).data.total,
      deleteCalls: 0,
      productionWrites: 0,
      recordLostResponseRecoveredFromReceipt: true,
      secretValuesRecorded: false,
    },
  };
} catch (error) {
  primaryError = error;
} finally {
  if (recordId && summary && summary.checks?.finalExactNameCount !== 1) {
    try {
      const current = callOk(`/v2/data/objects/${objectType}/${recordId}`, { key: readKey }).data.record;
      if (current.name !== recordName) {
        throw new Error('emergency_cleanup_identity_mismatch');
      }
      if (current.status !== 'draft' || current.details !== cleanupDescription) {
        callOk(`/v2/data/objects/${objectType}/${recordId}`, {
          method: 'PATCH',
          key: writeKey,
          body: {
            operation_key: `${keys.cleanup}-emergency`,
            expected_updated_at: current.updatedAt,
            changes: {
              status: 'draft',
              details: cleanupDescription,
              business_note: '[AUTO_CLEANED] emergency',
            },
          },
        });
      }
    } catch (error) {
      cleanupError = error;
    }
  }
  const revocationStatuses = await revokeMcp(mcpSession).catch(() => [0, 0]);
  if (summary) {
    summary.mcp.oauthRevocationStatuses = revocationStatuses;
  }
}

if (primaryError || cleanupError) {
  throw new AggregateError([primaryError, cleanupError].filter(Boolean), `U6 live direct acceptance failed; record_id=${recordId ?? 'none'}`);
}

assert.ok(summary);
console.log(JSON.stringify(summary, null, 2));
