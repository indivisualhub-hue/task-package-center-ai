import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAT_COLLECTIONS } from '../src/contract.mjs';
import { payloadData, payloadRows, request } from '../src/nocobase.mjs';

const READ_SERVICE = 'com.indivisual.nocobase.chatgpt-readonly-mcp.20260811';
const ACTION_SERVICE = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const READ_USERNAME = 'chatgpt_project_os_readonly_v01';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidencePath = resolve(root, 'evidence', 'unit2-readonly-boundary.json');
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function secret(service, account) {
  return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

async function readonlyToken() {
  const response = await request('/api/auth:signIn', {
    method: 'POST',
    body: { account: READ_USERNAME, password: secret(READ_SERVICE, 'nocobase_service_password') },
  });
  const token = payloadData(response.payload)?.token;
  if (!token) throw new Error('readonly_token_missing');
  return token;
}

async function count(token, collection) {
  const response = await request(`/api/${collection}:list?page=1&pageSize=1&fields=id`, { token });
  const meta = response.payload?.meta ?? response.payload?.data?.meta ?? {};
  return Number(meta.count ?? meta.total ?? payloadRows(response.payload).length);
}

async function inspectIdentity(name, token) {
  const checks = [];
  for (const definition of CHAT_COLLECTIONS) {
    const list = await request(`/api/${definition.name}:list?page=1&pageSize=20`, { token });
    const rows = payloadRows(list.payload);
    if (!rows.length) throw new Error(`readonly_test_record_missing:${name}:${definition.name}`);
    const record = rows[0];
    const get = await request(`/api/${definition.name}:get/${encodeURIComponent(record.id)}`, { token });
    if (!payloadData(get.payload)?.id) throw new Error(`readonly_get_failed:${name}:${definition.name}`);
    const beforeCount = await count(token, definition.name);
    const attempts = {
      create: await request(`/api/${definition.name}:create`, {
        method: 'POST', token, body: { data_type: '测试记录' }, allowError: true,
      }),
      update: await request(`/api/${definition.name}:update/${encodeURIComponent(record.id)}`, {
        method: 'POST', token, body: { data_type: '正式记录' }, allowError: true,
      }),
      destroy: await request(`/api/${definition.name}:destroy/${encodeURIComponent(record.id)}`, {
        method: 'POST', token, body: {}, allowError: true,
      }),
    };
    for (const [operation, response] of Object.entries(attempts)) {
      if (response.ok || ![401, 403].includes(response.status)) throw new Error(`readonly_write_not_denied:${name}:${definition.name}:${operation}:${response.status}`);
    }
    const afterCount = await count(token, definition.name);
    if (afterCount !== beforeCount) throw new Error(`readonly_attempt_changed_count:${name}:${definition.name}`);
    const afterGet = await request(`/api/${definition.name}:get/${encodeURIComponent(record.id)}`, { token });
    if (hash(payloadData(afterGet.payload)) !== hash(payloadData(get.payload))) throw new Error(`readonly_attempt_changed_record:${name}:${definition.name}`);
    checks.push({
      collection: definition.name,
      list_status: list.status,
      get_status: get.status,
      write_denials: Object.fromEntries(Object.entries(attempts).map(([operation, response]) => [operation, response.status])),
      count_before: beforeCount,
      count_after: afterCount,
      record_unchanged: true,
    });
  }
  return { identity: name, checks };
}

const identities = [
  { name: READ_USERNAME, token: await readonlyToken() },
  { name: 'chatgpt_action_task_rw_v01', token: secret(ACTION_SERVICE, 'nocobase_api_key') },
];
const results = [];
for (const identity of identities) results.push(await inspectIdentity(identity.name, identity.token));
const evidence = {
  result: 'PASS',
  environment: 'isolated-staging',
  completed_at: new Date().toISOString(),
  identities: results,
  conclusion: 'four_chat_tables_list_get_only_for_existing_ai_identities',
  secrets_recorded: false,
};
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify(evidence, null, 2));
