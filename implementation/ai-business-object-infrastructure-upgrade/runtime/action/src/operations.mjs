import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

function hash(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
}

export function validOperationKey(value) {
  return /^[A-Za-z0-9._:-]{12,120}$/.test(String(value ?? ''));
}

export class FileOperationStore {
  constructor(filePath) {
    if (!filePath) throw new Error('missing_operation_state_path');
    this.filePath = filePath;
    this.queue = Promise.resolve();
    this.state = null;
    this.readyPromise = this.load();
  }

  async load() {
    try {
      const parsed = JSON.parse(await readFile(this.filePath, 'utf8'));
      if (parsed?.schemaVersion !== 1 || !parsed.operations || typeof parsed.operations !== 'object') throw new Error('invalid_operation_state');
      this.state = parsed;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      this.state = { schemaVersion: 1, operations: {} };
      await this.persist(this.state);
    }
  }

  async ready() { await this.readyPromise; }

  async persist(state) {
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(temporary, `${JSON.stringify(state)}\n`, { mode: 0o600 });
    await rename(temporary, this.filePath);
  }

  async transaction(mutator) {
    const execute = async () => {
      await this.ready();
      const next = structuredClone(this.state);
      const result = await mutator(next);
      const entries = Object.entries(next.operations).sort((a, b) => a[1].createdAt - b[1].createdAt);
      for (const [key] of entries.slice(0, Math.max(0, entries.length - 2000))) delete next.operations[key];
      await this.persist(next);
      this.state = next;
      return result;
    };
    const result = this.queue.then(execute);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async begin(operationKey, fingerprintInput) {
    if (!validOperationKey(operationKey)) throw Object.assign(new Error('invalid_operation_key'), { code: 'invalid_operation_key', status: 400 });
    const keyHash = hash(operationKey);
    const fingerprint = hash(fingerprintInput);
    return this.transaction((state) => {
      const existing = state.operations[keyHash];
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw Object.assign(new Error('operation_key_conflict'), { code: 'operation_key_conflict', status: 409 });
        if (existing.status === 'committed') return { replay: true, result: structuredClone(existing.result) };
        throw Object.assign(new Error('operation_in_doubt'), { code: 'operation_in_doubt', status: 409 });
      }
      state.operations[keyHash] = { status: 'pending', fingerprint, createdAt: Date.now() };
      return { replay: false };
    });
  }

  async commit(operationKey, result) {
    await this.transaction((state) => {
      const record = state.operations[hash(operationKey)];
      if (!record || record.status !== 'pending') throw new Error('operation_commit_state_invalid');
      record.status = 'committed';
      record.result = structuredClone(result);
      record.updatedAt = Date.now();
    });
  }

  async fail(operationKey, code) {
    await this.transaction((state) => {
      const record = state.operations[hash(operationKey)];
      if (!record || record.status !== 'pending') return;
      record.status = 'failed_or_in_doubt';
      record.error = String(code ?? 'write_failed_or_in_doubt').slice(0, 120);
      record.updatedAt = Date.now();
    });
  }
}
