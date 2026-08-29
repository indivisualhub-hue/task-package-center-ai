import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const SCHEMA_VERSION = 1;

function emptyState() {
  return { schemaVersion: SCHEMA_VERSION, blockedJtis: {}, refreshTokens: {} };
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function finiteEpoch(value) {
  return Number.isInteger(value) && value > 0;
}

function validateState(value) {
  if (!value || value.schemaVersion !== SCHEMA_VERSION) throw new Error('invalid_oauth_state');
  if (!value.blockedJtis || typeof value.blockedJtis !== 'object' || Array.isArray(value.blockedJtis)) {
    throw new Error('invalid_oauth_state');
  }
  if (!value.refreshTokens || typeof value.refreshTokens !== 'object' || Array.isArray(value.refreshTokens)) {
    throw new Error('invalid_oauth_state');
  }
  for (const [jti, expiresAt] of Object.entries(value.blockedJtis)) {
    if (!jti || !finiteEpoch(expiresAt)) throw new Error('invalid_oauth_state');
  }
  for (const [hash, record] of Object.entries(value.refreshTokens)) {
    if (!/^[a-f0-9]{64}$/.test(hash) || !record || typeof record !== 'object') throw new Error('invalid_oauth_state');
    if (typeof record.clientId !== 'string' || !record.clientId) throw new Error('invalid_oauth_state');
    if (!Array.isArray(record.scopes) || record.scopes.some((scope) => typeof scope !== 'string')) throw new Error('invalid_oauth_state');
    if (typeof record.resource !== 'string' || !record.resource || !finiteEpoch(record.expiresAt)) throw new Error('invalid_oauth_state');
  }
  return value;
}

function cleanup(state, now = Math.floor(Date.now() / 1000)) {
  for (const [jti, expiresAt] of Object.entries(state.blockedJtis)) {
    if (expiresAt <= now) delete state.blockedJtis[jti];
  }
  for (const [hash, record] of Object.entries(state.refreshTokens)) {
    if (record.expiresAt <= now) delete state.refreshTokens[hash];
  }
}

export class FileOAuthStateStore {
  constructor(filePath) {
    if (!filePath) throw new Error('missing_oauth_state_path');
    this.filePath = filePath;
    this.state = null;
    this.queue = Promise.resolve();
    this.readyPromise = this.load();
  }

  async load() {
    try {
      const parsed = JSON.parse(await readFile(this.filePath, 'utf8'));
      this.state = validateState(parsed);
      cleanup(this.state);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new Error('invalid_oauth_state', { cause: error });
      this.state = emptyState();
      await this.persist(this.state);
    }
  }

  async ready() {
    await this.readyPromise;
  }

  async persist(state) {
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
    await writeFile(temporary, `${JSON.stringify(state)}\n`, { mode: 0o600 });
    await rename(temporary, this.filePath);
  }

  async transaction(mutator) {
    const execute = async () => {
      await this.ready();
      const next = structuredClone(this.state);
      cleanup(next);
      const result = await mutator(next);
      await this.persist(next);
      this.state = next;
      return result;
    };
    const result = this.queue.then(execute);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async isJtiBlocked(jti) {
    await this.ready();
    const expiresAt = this.state.blockedJtis[jti];
    return finiteEpoch(expiresAt) && expiresAt > Math.floor(Date.now() / 1000);
  }

  async inspectRefresh(token) {
    await this.ready();
    const record = this.state.refreshTokens[tokenHash(token)];
    if (!record || record.expiresAt <= Math.floor(Date.now() / 1000)) return undefined;
    return structuredClone(record);
  }

  async commitGrant({ consumeJti, rotateRefreshToken, validateRefresh, newRefreshToken, refreshRecord }) {
    return this.transaction((state) => {
      const now = Math.floor(Date.now() / 1000);
      if (consumeJti) {
        if (state.blockedJtis[consumeJti.jti] > now) throw new Error('invalid_grant');
        state.blockedJtis[consumeJti.jti] = consumeJti.expiresAt;
      }
      if (rotateRefreshToken) {
        const oldHash = tokenHash(rotateRefreshToken);
        const oldRecord = state.refreshTokens[oldHash];
        if (!oldRecord || oldRecord.expiresAt <= now) throw new Error('invalid_grant');
        validateRefresh(oldRecord);
        delete state.refreshTokens[oldHash];
      }
      if (newRefreshToken) {
        const newHash = tokenHash(newRefreshToken);
        if (state.refreshTokens[newHash]) throw new Error('refresh_token_collision');
        state.refreshTokens[newHash] = refreshRecord;
      }
    });
  }

  async revokeJti(jti, expiresAt) {
    await this.transaction((state) => {
      state.blockedJtis[jti] = expiresAt;
    });
  }

  async revokeRefresh(token) {
    return this.transaction((state) => {
      const hash = tokenHash(token);
      const existed = Boolean(state.refreshTokens[hash]);
      delete state.refreshTokens[hash];
      return existed;
    });
  }
}

export const OAUTH_STATE = Object.freeze({ SCHEMA_VERSION });
