import { randomBytes, randomUUID } from 'node:crypto';
import type { SessionKeyProvider } from '../ports/session-key-provider.port.js';
import type { SessionKeyRepository } from '../repositories/session-key.repository.js';

export interface DataKey {
  readonly kid: string;
  readonly key: Buffer;
}

/**
 * Hands out the data key that encrypts refresh tokens: the active key for new
 * sessions, any key by `kid` for existing ones. Unwrapped keys are cached in
 * process memory only (they are exactly as sensitive as the process).
 *
 * First use creates the key with `INSERT ... ON CONFLICT DO NOTHING`; the replica
 * that loses the race reads the winner's row and discards its own key.
 */
export class DataKeyService {
  private readonly cache = new Map<string, Buffer>();
  private active: DataKey | undefined;

  constructor(
    private readonly repository: SessionKeyRepository,
    private readonly provider: SessionKeyProvider,
  ) {}

  async activeKey(): Promise<DataKey> {
    if (this.active !== undefined) {
      return this.active;
    }
    const existing = await this.repository.findActive();
    const row = existing ?? (await this.createFirstKey());
    const key = await this.provider.unwrap(row.wrappedDek, row.kid);
    this.cache.set(row.kid, key);
    this.active = { kid: row.kid, key };
    return this.active;
  }

  async keyFor(kid: string): Promise<Buffer | undefined> {
    const cached = this.cache.get(kid);
    if (cached !== undefined) {
      return cached;
    }
    const row = await this.repository.findByKid(kid);
    if (row === undefined) {
      return undefined;
    }
    const key = await this.provider.unwrap(row.wrappedDek, row.kid);
    this.cache.set(kid, key);
    return key;
  }

  private async createFirstKey(): Promise<{ kid: string; wrappedDek: Buffer }> {
    const kid = randomUUID();
    const wrapped = await this.provider.wrap(randomBytes(32), kid);
    const inserted = await this.repository.insertActive(kid, wrapped, this.provider.name);
    if (inserted !== undefined) {
      return inserted;
    }
    const winner = await this.repository.findActive();
    if (winner === undefined) {
      throw new Error('No active session key exists after a conflicting insert.');
    }
    return winner;
  }
}
