import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LocalKeyProvider } from '../adapters/local-key-provider.js';
import type {
  SessionKeyRow,
  SessionKeyRepository,
} from '../repositories/session-key.repository.js';
import { DataKeyService } from './data-key.service.js';

class FakeRepository {
  rows: SessionKeyRow[] = [];
  insertCalls = 0;
  /** Simulates losing the race: the insert returns nothing and a winner already exists. */
  loseRace: SessionKeyRow | undefined;

  findActive(): Promise<SessionKeyRow | undefined> {
    return Promise.resolve(this.rows[0]);
  }
  findByKid(kid: string): Promise<SessionKeyRow | undefined> {
    return Promise.resolve(this.rows.find((row) => row.kid === kid));
  }
  insertActive(
    kid: string,
    wrappedDek: Buffer,
    provider: string,
  ): Promise<SessionKeyRow | undefined> {
    this.insertCalls += 1;
    if (this.loseRace !== undefined) {
      this.rows.push(this.loseRace);
      return Promise.resolve(undefined);
    }
    const row = { kid, wrappedDek, provider };
    this.rows.push(row);
    return Promise.resolve(row);
  }
}

const build = () => {
  const repository = new FakeRepository();
  const provider = new LocalKeyProvider(randomBytes(32));
  const service = new DataKeyService(repository as unknown as SessionKeyRepository, provider);
  return { repository, provider, service };
};

describe('DataKeyService', () => {
  it('creates the first key once and reuses it', async () => {
    const { repository, service } = build();
    const first = await service.activeKey();
    const second = await service.activeKey();

    expect(first.key).toHaveLength(32);
    expect(second).toBe(first);
    expect(repository.insertCalls).toBe(1);
  });

  it('stores the key wrapped, never in the clear', async () => {
    const { repository, service } = build();
    const { key } = await service.activeKey();
    expect(repository.rows[0]?.wrappedDek.includes(key)).toBe(false);
  });

  it('adopts the winner when another replica created the key first', async () => {
    const { repository, provider, service } = build();
    const winnerKid = randomUUID();
    const winnerKey = randomBytes(32);
    repository.loseRace = {
      kid: winnerKid,
      wrappedDek: await provider.wrap(winnerKey, winnerKid),
      provider: 'local',
    };
    repository.rows = [];

    const active = await service.activeKey();

    expect(active.kid).toBe(winnerKid);
    expect(active.key.equals(winnerKey)).toBe(true);
  });

  it('finds an older key by kid and returns undefined for an unknown one', async () => {
    const { service } = build();
    const { kid, key } = await service.activeKey();

    expect((await service.keyFor(kid))?.equals(key)).toBe(true);
    expect(await service.keyFor(randomUUID())).toBeUndefined();
  });
});
