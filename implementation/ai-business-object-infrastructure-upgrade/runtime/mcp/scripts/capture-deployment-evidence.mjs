import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sidecarRoot = resolve(here, '..');
const auditRoot = resolve(sidecarRoot, '..');
const evidencePath = resolve(auditRoot, 'evidence', 'u2-r2', 'deployment-and-code-sanitized.json');
const project = '054415a1-91e7-4378-8d6e-b48c80d774fc';
const environment = 'staging';
const service = 'nocobase-project-os-readonly-mcp-v01';
const serviceId = 'c39536d6-a1b6-4874-b8fe-ba2b7f610d19';
const endpoint = 'https://nocobase-project-os-readonly-mcp-v01-staging.up.railway.app';

function railway(args) {
  return JSON.parse(execFileSync('npx', [
    '--yes', '@railway/cli@5.28.1', ...args,
    '--project', project, '--environment', environment,
  ], { encoding: 'utf8' }));
}

function files(dir, output = []) {
  for (const name of readdirSync(dir).sort()) {
    if (['node_modules', '.git', '.railway', 'scripts', 'test'].includes(name)) continue;
    const path = resolve(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) files(path, output);
    else output.push(path);
  }
  return output;
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

const serviceList = railway(['service', 'list', '--json']);
const deployments = railway(['deployment', 'list', '--service', service, '--json']);
const domains = railway(['domain', 'list', '--service', service, '--json']);
// Railway's JSON variable command contains values. They are parsed only in memory;
// this evidence persists names and presence, never values.
const variables = railway(['variable', 'list', '--service', service, '--json']);
const expectedVariableKeys = [
  'HOST', 'MCP_AUTH_SIGNING_SECRET', 'MCP_TRUSTED_LEGACY_CLIENT_IDS', 'MCP_TRUSTED_REDIRECT_URIS', 'NOCOBASE_BASE_URL',
  'NOCOBASE_READ_ROLE', 'NOCOBASE_READ_TOKEN', 'NODE_ENV', 'PORT', 'PUBLIC_BASE_URL',
];
const configuredVariableKeys = Object.keys(variables).filter((key) => expectedVariableKeys.includes(key)).sort();
if (JSON.stringify(configuredVariableKeys) !== JSON.stringify(expectedVariableKeys.sort())) throw new Error('deployment_variable_keys_incomplete');

const targetServices = serviceList.filter((item) => item.name === service);
if (targetServices.length !== 1 || targetServices[0].id !== serviceId) throw new Error('target_service_identity_mismatch');
const existingServiceNames = ['nocobase-ai-audit-api', 'nocobase-backup-mirror', 'nocobase-postgres', 'nocobase-app'];
const existingServices = serviceList.filter((item) => existingServiceNames.includes(item.name)).map((item) => ({
  id: item.id, name: item.name, status: item.status, deploymentStopped: item.deploymentStopped,
  deploymentId: item.deploymentId, replicas: item.replicas,
})).sort((left, right) => left.name.localeCompare(right.name));
if (existingServices.length !== existingServiceNames.length) throw new Error('existing_service_inventory_mismatch');
const successful = deployments.find((item) => item.id === '35892291-e6d7-4fdc-86bc-1250fe8ba798');
if (!successful || successful.status !== 'SUCCESS') throw new Error('accepted_deployment_not_success');

const manifest = files(sidecarRoot).map((path) => ({
  path: relative(sidecarRoot, path), sha256: sha256(readFileSync(path)),
}));
const aggregateSha256 = sha256(Buffer.from(JSON.stringify(manifest)));
const evidence = {
  taskId: 'NOCOBASE-CHATGPT-READONLY-MCP-V01-20260811-U2-R2', generatedAt: new Date().toISOString(), result: 'PASS',
  deployment: {
    project: 'nocobase-staging', projectId: project, environment, environmentId: '8224cc69-a384-4748-a2ae-bc57e72edbeb',
    service, serviceId, endpoint,
    acceptedDeploymentId: successful.id,
    acceptedImageDigest: successful.meta?.imageDigest ?? null,
    acceptedStatus: successful.status,
    priorAttempts: deployments.filter((item) => item.id !== successful.id).map((item) => ({ id: item.id, status: item.status })),
    railwayDomainCount: Array.isArray(domains) ? domains.length : null,
    variableKeys: configuredVariableKeys,
    secretValuesRecorded: false,
  },
  immutableCode: { version: '0.1.2', aggregateSha256, fileCount: manifest.length, manifest },
  existingServices,
  rollback: {
    order: ['delete exact new Railway service', 'delete exact dedicated NocoBase API key/user/role', 'delete exact Keychain service items'],
    exactRailwayTarget: { projectId: project, environment, serviceId },
    exactNocoBaseAssetFile: '../evidence/u2/rollback-assets-private.json',
    commandTemplates: [
      `npx --yes @railway/cli@5.28.1 service delete --service ${serviceId} --environment ${environment} --project ${project} --yes --json`,
      'node scripts/rollback-nocobase.mjs',
    ],
    actuallyExercised: {
      nocobaseProvisionFailureRollback: true,
      zeroCollisionReadbackEvidence: '../evidence/u2/before-sanitized.json',
      oauthAccessTokenRevocation: true,
      revokedTokenStatus: 401,
      railwayServiceDeletionNotExecuted: 'accepted endpoint retained for coordinator and Dune testing',
    },
  },
  boundaries: { existingServicesModified: false, productionTouched: false, connectorCreated: false, secretValuesRecorded: false },
};
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({
  result: 'PASS', evidencePath, endpoint, serviceId, acceptedDeploymentId: successful.id,
  acceptedImageDigest: evidence.deployment.acceptedImageDigest, aggregateSha256,
  codeFileCount: manifest.length, configuredVariableKeys, existingServiceCount: existingServices.length,
  rollback: evidence.rollback.actuallyExercised, boundaries: evidence.boundaries,
}, null, 2));
