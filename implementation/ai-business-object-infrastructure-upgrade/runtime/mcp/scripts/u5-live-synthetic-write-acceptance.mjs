import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const apiBase = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
const mcpEndpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';
const callback = 'https://chatgpt.com/connector/oauth/JgmgKPf64OMs';
const keychainService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const proxy = 'http://127.0.0.1:6789';

function keychain(account) {
  return execFileSync('security', [
    'find-generic-password', '-s', keychainService, '-a', account, '-w',
  ], { encoding: 'utf8' }).trim();
}

const writeKey = keychain('action_api_key');
const readKey = keychain('unified_api_read_key');
assert.ok(writeKey.length >= 32);
assert.ok(readKey.length >= 32);
assert.notEqual(writeKey, readKey);

function urlFor(path, query = {}) {
  const url = new URL(path, apiBase);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }
  return url;
}

function curlRaw(path, { method = 'GET', body, key = writeKey, query = {} } = {}) {
  const output = execFileSync('curl', [
    '--silent', '--show-error', '--max-time', '45', '--proxy', proxy,
    '--request', method,
    '--header', 'Accept: application/json',
    '--header', `Authorization: Bearer ${key}`,
    ...(body === undefined ? [] : [
      '--header', 'Content-Type: application/json', '--data-binary', JSON.stringify(body),
    ]),
    '--write-out', '\n%{http_code}',
    urlFor(path, query).toString(),
  ], { encoding: 'utf8', maxBuffer: 5_000_000 });
  const split = output.lastIndexOf('\n');
  return {
    status: Number(output.slice(split + 1)),
    payload: JSON.parse(output.slice(0, split)),
  };
}

function call(path, { expect = 200, ...options } = {}) {
  const result = curlRaw(path, options);
  assert.equal(
    result.status,
    expect,
    `${options.method ?? 'GET'} ${path} returned ${result.status}: ${JSON.stringify(result.payload)}`,
  );
  return result.payload;
}

function discardSuccessfulResponse(path, { method, body }) {
  execFileSync('curl', [
    '--silent', '--show-error', '--fail-with-body', '--max-time', '45', '--proxy', proxy,
    '--request', method,
    '--header', 'Accept: application/json',
    '--header', `Authorization: Bearer ${writeKey}`,
    '--header', 'Content-Type: application/json',
    '--data-binary', JSON.stringify(body),
    '--output', '/dev/null',
    urlFor(path).toString(),
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
}

function exactName(name, key = writeKey) {
  return call('/v2/data/objects', {
    key,
    query: {
      object_type: 'projects',
      filters_json: JSON.stringify({ name }),
      sort: 'id',
      page: 1,
      page_size: 50,
    },
  });
}

function form(values) {
  return new URLSearchParams(values).toString();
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
      client_name: '[U5_SYNTH][AUTO_CLEAN] live write independent readback',
    }),
  });
  assert.equal(registrationResponse.status, 201);
  const registration = await registrationResponse.json();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(12).toString('base64url');
  const authorizeUrl = new URL(metadata.authorization_endpoint);
  for (const [key, value] of Object.entries({
    response_type: 'code', client_id: registration.client_id, redirect_uri: callback,
    scope: 'mcp:read offline_access', state, code_challenge: challenge,
    code_challenge_method: 'S256', resource: `${mcpEndpoint}/mcp`,
  })) authorizeUrl.searchParams.set(key, value);
  const authorization = await fetch(authorizeUrl, { redirect: 'manual' });
  assert.equal(authorization.status, 302);
  const callbackUrl = new URL(authorization.headers.get('location'));
  assert.equal(callbackUrl.origin + callbackUrl.pathname, callback);
  assert.equal(callbackUrl.searchParams.get('state'), state);
  const tokenResponse = await fetch(metadata.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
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
  const client = new Client({ name: 'u5-live-write-independent-readback', version: '1.0.0' });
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
      body: form({ token, client_id: session.registration.client_id }),
    }).catch(() => null);
    statuses.push(response?.status ?? 0);
  }
  return statuses;
}

const suffix = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${randomBytes(3).toString('hex')}`;
const projectName = `[U5_SYNTH][AUTO_CLEAN] Unified API Project ${suffix}`;
const initialDescription = `[U5_SYNTH] isolated staging create ${suffix}`;
const activeDescription = `[U5_SYNTH] active write verification ${suffix}`;
const cleanedDescription = `[AUTO_CLEANED][RETAINED_FOR_AUDIT] U5 synthetic project ${suffix}`;
const keys = {
  create: `u5.create.${suffix}`,
  identityConflict: `u5.identity.${suffix}`,
  update: `u5.update.${suffix}`,
  stale: `u5.stale.${suffix}`,
  cleanup: `u5.cleanup.${suffix}`,
  emergencyCleanup: `u5.emergency.${suffix}`,
};

let recordId = null;
let cleanupConfirmed = false;
let mcpSession = null;
let primaryError = null;
let cleanupError = null;
let summary = null;

try {
  const manifest = call('/v2/data/manifest', { key: readKey });
  assert.equal(manifest.service_version, '0.5.0');
  assert.equal(manifest.data.objects.projects.idempotent_create_supported, true);
  assert.deepEqual(manifest.data.objects.projects.create_identity_fields, ['name']);

  const before = exactName(projectName, readKey);
  assert.equal(before.data.total, 0, 'synthetic name must be absent before create');

  const createBody = {
    object_type: 'projects',
    operation_key: keys.create,
    values: { name: projectName, description: initialDescription, status: 'draft' },
  };
  const createdEnvelope = call('/v2/data/objects', { method: 'POST', body: createBody });
  const created = createdEnvelope.data;
  assert.equal(created.verified, true);
  assert.equal(created.replayed, false);
  assert.equal(created.receipt.status, 'committed');
  recordId = Number(created.record.id);
  assert.ok(Number.isSafeInteger(recordId) && recordId > 0);
  assert.equal(created.record.name, projectName);
  assert.equal(created.record.status, 'draft');

  const createReceipt = call(`/v2/data/operations/${encodeURIComponent(keys.create)}`, { key: readKey }).data;
  const createExact = call(`/v2/data/objects/projects/${recordId}`, { key: readKey }).data.record;
  const createAudit = call(`/v2/data/objects/audit_logs/${created.audit.id}`, { key: readKey }).data.record;
  assert.equal(createReceipt.status, 'committed');
  assert.equal(Number(createReceipt.record_id), recordId);
  assert.equal(Number(createReceipt.audit_id), Number(created.audit.id));
  assert.equal(createExact.id, recordId);
  assert.equal(createAudit.operation_key, keys.create);
  assert.equal(createAudit.result, 'success');

  const replay = call('/v2/data/objects', { method: 'POST', body: createBody }).data;
  assert.equal(replay.replayed, true);
  assert.equal(Number(replay.record.id), recordId);
  assert.equal(Number(replay.audit.id), Number(created.audit.id));

  const payloadConflict = curlRaw('/v2/data/objects', {
    method: 'POST',
    body: {
      ...createBody,
      values: { ...createBody.values, description: '[U5_SYNTH][MUST_NOT_APPLY] same key conflict' },
    },
  });
  assert.equal(payloadConflict.status, 409);
  assert.equal(payloadConflict.payload.error.code, 'operation_key_conflict');

  const identityConflict = curlRaw('/v2/data/objects', {
    method: 'POST',
    body: { ...createBody, operation_key: keys.identityConflict },
  });
  assert.equal(identityConflict.status, 409);
  assert.equal(identityConflict.payload.error.code, 'operation_identity_conflict');
  const identityReceipt = call(`/v2/data/operations/${encodeURIComponent(keys.identityConflict)}`, { key: readKey }).data;
  assert.equal(identityReceipt.status, 'failed');
  assert.equal(identityReceipt.error.code, 'operation_identity_conflict');
  assert.equal(exactName(projectName, readKey).data.total, 1);

  const updateBody = {
    operation_key: keys.update,
    expected_updated_at: createExact.updatedAt,
    changes: { status: 'active', description: activeDescription },
  };
  const updated = call(`/v2/data/objects/projects/${recordId}`, {
    method: 'PATCH', body: updateBody,
  }).data;
  assert.equal(updated.verified, true);
  assert.equal(updated.replayed, false);
  assert.equal(updated.record.status, 'active');
  assert.equal(updated.record.description, activeDescription);
  assert.equal(updated.receipt.status, 'committed');
  const updateAudit = call(`/v2/data/objects/audit_logs/${updated.audit.id}`, { key: readKey }).data.record;
  assert.equal(updateAudit.operation_key, keys.update);
  assert.equal(updateAudit.result, 'success');

  const stale = curlRaw(`/v2/data/objects/projects/${recordId}`, {
    method: 'PATCH',
    body: {
      operation_key: keys.stale,
      expected_updated_at: createExact.updatedAt,
      changes: { description: '[U5_SYNTH][MUST_NOT_APPLY] stale update' },
    },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.payload.error.code, 'stale_record_version');
  const staleReceipt = call(`/v2/data/operations/${encodeURIComponent(keys.stale)}`, { key: readKey }).data;
  assert.equal(staleReceipt.status, 'failed');
  assert.equal(staleReceipt.error.code, 'stale_record_version');
  const afterStale = call(`/v2/data/objects/projects/${recordId}`, { key: readKey }).data.record;
  assert.equal(afterStale.status, 'active');
  assert.equal(afterStale.description, activeDescription);

  const cleanupBody = {
    operation_key: keys.cleanup,
    expected_updated_at: afterStale.updatedAt,
    changes: { status: 'draft', description: cleanedDescription },
  };
  // Model a client that cannot use the first success payload: the HTTP body is
  // deliberately discarded, and recovery starts only from the durable receipt.
  discardSuccessfulResponse(`/v2/data/objects/projects/${recordId}`, {
    method: 'PATCH', body: cleanupBody,
  });
  const cleanupReceipt = call(`/v2/data/operations/${encodeURIComponent(keys.cleanup)}`, { key: readKey }).data;
  assert.equal(cleanupReceipt.status, 'committed');
  assert.equal(Number(cleanupReceipt.record_id), recordId);
  assert.equal(cleanupReceipt.record.status, 'draft');
  assert.equal(cleanupReceipt.record.description, cleanedDescription);
  const cleanupReplay = call(`/v2/data/objects/projects/${recordId}`, {
    method: 'PATCH', body: cleanupBody,
  }).data;
  assert.equal(cleanupReplay.replayed, true);
  assert.equal(Number(cleanupReplay.record.id), recordId);
  assert.equal(Number(cleanupReplay.audit.id), Number(cleanupReceipt.audit_id));
  const cleanupAudit = call(`/v2/data/objects/audit_logs/${cleanupReceipt.audit_id}`, { key: readKey }).data.record;
  assert.equal(cleanupAudit.operation_key, keys.cleanup);
  assert.equal(cleanupAudit.result, 'success');

  const finalByReadKey = call(`/v2/data/objects/projects/${recordId}`, { key: readKey });
  const finalRecord = finalByReadKey.data.record;
  assert.equal(finalRecord.status, 'draft');
  assert.equal(finalRecord.description, cleanedDescription);
  const finalMatches = exactName(projectName, readKey);
  assert.equal(finalMatches.data.total, 1);
  assert.equal(Number(finalMatches.data.items[0].id), recordId);
  cleanupConfirmed = true;

  mcpSession = await openMcp();
  const mcpExact = toolJson(await mcpSession.client.callTool({
    name: 'get_business_object_exact',
    arguments: { objectType: 'projects', recordId },
  }));
  assert.deepEqual(
    { api_version: mcpExact.api_version, service_version: mcpExact.service_version, registry_version: mcpExact.registry_version, data: mcpExact.data },
    { api_version: finalByReadKey.api_version, service_version: finalByReadKey.service_version, registry_version: finalByReadKey.registry_version, data: finalByReadKey.data },
  );
  const mcpQuery = toolJson(await mcpSession.client.callTool({
    name: 'query_business_objects',
    arguments: {
      objectType: 'projects', filtersJson: JSON.stringify({ name: projectName }),
      sort: 'id', page: 1, pageSize: 50,
    },
  }));
  assert.equal(mcpQuery.data.total, 1);
  assert.equal(Number(mcpQuery.data.items[0].id), recordId);
  assert.equal(mcpQuery.data.items[0].status, 'draft');

  summary = {
    result: 'PASS',
    environment: 'isolated_staging',
    api: { version: manifest.service_version, registryVersion: manifest.registry_version },
    mcp: { endpoint: mcpEndpoint, version: '0.4.0', exactParity: true, queryMatchCount: mcpQuery.data.total },
    synthetic: { objectType: 'projects', recordId, name: projectName, finalStatus: 'draft', cleanupMarker: cleanedDescription },
    operations: {
      create: { key: keys.create, auditId: created.audit.id, receiptStatus: createReceipt.status },
      update: { key: keys.update, auditId: updated.audit.id, receiptStatus: updated.receipt.status },
      cleanup: { key: keys.cleanup, auditId: cleanupReceipt.audit_id, receiptStatus: cleanupReceipt.status, firstResponseDiscarded: true, replayed: true },
    },
    negatives: {
      sameKeyDifferentPayload: { status: payloadConflict.status, code: payloadConflict.payload.error.code },
      differentKeySameIdentity: { status: identityConflict.status, code: identityConflict.payload.error.code, receiptStatus: identityReceipt.status },
      staleUpdate: { status: stale.status, code: stale.payload.error.code, receiptStatus: staleReceipt.status },
    },
    checks: {
      preCollisionCount: before.data.total,
      finalExactNameCount: finalMatches.data.total,
      recordAuditReceiptConsistent: true,
      clientLostResponseRecoveredFromReceipt: true,
      compensatingCleanupConfirmed: cleanupConfirmed,
      secretValuesRecorded: false,
      deleteCalls: 0,
      productionWrites: 0,
    },
  };
} catch (error) {
  primaryError = error;
} finally {
  if (recordId && !cleanupConfirmed) {
    try {
      const current = call(`/v2/data/objects/projects/${recordId}`, { key: readKey }).data.record;
      assert.equal(current.name, projectName, 'emergency cleanup identity mismatch');
      if (current.status !== 'draft' || current.description !== cleanedDescription) {
        call(`/v2/data/objects/projects/${recordId}`, {
          method: 'PATCH',
          body: {
            operation_key: keys.emergencyCleanup,
            expected_updated_at: current.updatedAt,
            changes: { status: 'draft', description: cleanedDescription },
          },
        });
      }
      const cleaned = call(`/v2/data/objects/projects/${recordId}`, { key: readKey }).data.record;
      assert.equal(cleaned.status, 'draft');
      assert.equal(cleaned.description, cleanedDescription);
      cleanupConfirmed = true;
    } catch (error) {
      cleanupError = error;
    }
  }
  const revocationStatuses = await revokeMcp(mcpSession).catch(() => [0, 0]);
  if (summary) {
    assert.deepEqual(revocationStatuses, [200, 200]);
    summary.mcp.oauthRevocationStatuses = revocationStatuses;
  }
}

if (primaryError || cleanupError) {
  throw new AggregateError(
    [primaryError, cleanupError].filter(Boolean),
    `U5 live write acceptance failed; record_id=${recordId ?? 'none'}; cleanup_confirmed=${cleanupConfirmed}`,
  );
}

assert.ok(summary);
assert.equal(cleanupConfirmed, true);
console.log(JSON.stringify(summary, null, 2));
