import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import { CRYPTO_ERROR_REASONS } from '../src/platform/crypto/crypto.errors.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import {
  EscrowPrivateKey,
  EscrowSealer,
  generateEscrowKeys,
} from '../src/platform/crypto/escrow.js';
import { recoverFromEscrow } from '../src/platform/crypto/escrow-recovery.js';
import {
  CANARY_HOLDER,
  DrizzleKeyCanaryStore,
  KeyCanary,
} from '../src/platform/crypto/key-canary.js';
import { type KeyHolders, keyHolders } from '../src/platform/crypto/key-holders.js';
import { markKeyLost } from '../src/platform/crypto/mark-key-lost.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { proveKeys } from '../src/platform/crypto/prove-keys.js';
import type { Database } from '../src/platform/database/database.js';
import { HOLDER_A, HOLDER_B, insertHolder } from './support/key-holder-fixture.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { PersonKeyUpkeep } from '../src/platform/crypto/person-key-upkeep.js';

/** The canary and the way back after a lost key store, against real row security (ADR-0019 D5). */

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSON_1 = '11111111-1111-4111-8111-111111111111';
const PERSON_2 = '22222222-2222-4222-8222-222222222222';
const ROOT_1 = new Uint8Array(32).fill(1);
const ROOT_2 = new Uint8Array(32).fill(2);
const quiet = { info: vi.fn(), debug: vi.fn(), error: vi.fn() };

let postgres: MigratedPostgres;
let database: Database;
let holders: KeyHolders;
let escrow: EscrowSealer;
let privateKey: EscrowPrivateKey;

/** The services of a process whose key store holds `port`'s keys. */
function on(port: DevelopmentKeyPort) {
  const keys = new PersonKeyUpkeep(port, new DrizzlePersonDataKeyStore(), quiet, { escrow });
  const canary = new KeyCanary(new ColumnEncryption(keys, quiet), new DrizzleKeyCanaryStore());
  return { keys, canary };
}

const plant = ({ canary }: ReturnType<typeof on>) =>
  holders.run(CANARY_HOLDER, (tx) => canary.plant(tx, TENANT));

const firstKey = ({ keys }: ReturnType<typeof on>, holder: string, person: string) =>
  holders.run(holder, (tx) => keys.forSubject(tx, person));

const stored = async () => {
  const { rows } = await postgres.adminPool.query<{
    subject_id: string;
    wrapped_key: Buffer | null;
    escrow_wrapped_key: Buffer | null;
  }>('select subject_id, wrapped_key, escrow_wrapped_key from person_data_key order by subject_id');
  return rows;
};

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'A')`, [TENANT]);
  await insertHolder(postgres.adminPool, TENANT, HOLDER_A);
  await insertHolder(postgres.adminPool, TENANT, HOLDER_B);
  database = postgres.createAppDatabase(4);
  holders = keyHolders(database, TENANT);
  const generated = generateEscrowKeys();
  escrow = EscrowSealer.parse(generated.sealerFile);
  privateKey = EscrowPrivateKey.fromSecret(generated.secret);
});

afterAll(async () => {
  await postgres.stop();
});

beforeEach(async () => {
  await postgres.adminPool.query('delete from person_data_key');
  await postgres.adminPool.query('delete from key_canary');
});

describe('proving the key store', () => {
  it('fails on a lost wrapping key that the canary does not use', async () => {
    await plant(on(new DevelopmentKeyPort(ROOT_1)));
    await firstKey(on(new DevelopmentKeyPort(ROOT_2, [ROOT_1])), HOLDER_B, PERSON_2);

    const older = on(new DevelopmentKeyPort(ROOT_1));
    const lost = new DevelopmentKeyPort(ROOT_2).wrappingKeyId;
    await expect(
      holders.run(CANARY_HOLDER, (tx) => older.canary.check(tx)),
    ).resolves.toBeUndefined();
    await expect(proveKeys(holders, older.keys, older.canary)).rejects.toThrow(lost);

    const whole = on(new DevelopmentKeyPort(ROOT_2, [ROOT_1]));
    await expect(proveKeys(holders, whole.keys, whole.canary)).resolves.toEqual({
      wrappingKeys: 2,
      lost: 0,
    });
  });
});

describe('recovery from escrow', () => {
  it('brings back every holder’s keys', async () => {
    const before = on(new DevelopmentKeyPort(ROOT_1));
    await plant(before);
    const first = await firstKey(before, HOLDER_A, PERSON_1);
    const second = await firstKey(before, HOLDER_B, PERSON_2);

    const after = on(new DevelopmentKeyPort(ROOT_2));
    await expect(recoverFromEscrow(holders, after.keys, after.canary, privateKey)).resolves.toEqual(
      {
        recovered: 3,
        alreadyOpen: 0,
        lost: 0,
        left: [],
      },
    );
    await expect(firstKey(after, HOLDER_A, PERSON_1)).resolves.toEqual(first);
    await expect(firstKey(after, HOLDER_B, PERSON_2)).resolves.toEqual(second);
  });

  it('goes on past a damaged copy and names its key', async () => {
    const before = on(new DevelopmentKeyPort(ROOT_1));
    await plant(before);
    const damaged = await firstKey(before, HOLDER_A, PERSON_1);
    await firstKey(before, HOLDER_B, PERSON_2);
    await postgres.adminPool.query(
      `update person_data_key set escrow_wrapped_key = decode(repeat('ab', 544), 'hex')
        where key_id = $1`,
      [damaged.keyId],
    );

    const after = on(new DevelopmentKeyPort(ROOT_2));
    await expect(recoverFromEscrow(holders, after.keys, after.canary, privateKey)).resolves.toEqual(
      {
        recovered: 2,
        alreadyOpen: 0,
        lost: 0,
        left: [damaged.keyId],
      },
    );
    await expect(firstKey(after, HOLDER_B, PERSON_2)).resolves.toBeDefined();
  });

  it('changes nothing without a canary, and says what to do', async () => {
    await firstKey(on(new DevelopmentKeyPort(ROOT_1)), HOLDER_A, PERSON_1);
    const before = await stored();

    const after = on(new DevelopmentKeyPort(ROOT_2));
    const recovery = recoverFromEscrow(holders, after.keys, after.canary, privateKey);
    await expect(recovery).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.canaryMissing });
    await expect(recovery).rejects.toThrow('keys:canary plant');
    await expect(stored()).resolves.toEqual(before);
  });
});

/** A recovery that had to leave `PERSON_1` behind: the state an operator then has to resolve. */
async function partlyRecovered() {
  const before = on(new DevelopmentKeyPort(ROOT_1));
  await plant(before);
  const damaged = await firstKey(before, HOLDER_A, PERSON_1);
  await firstKey(before, HOLDER_B, PERSON_2);
  const { rows } = await postgres.adminPool.query<{ copy: Buffer }>(
    'select escrow_wrapped_key as copy from person_data_key where key_id = $1',
    [damaged.keyId],
  );
  await postgres.adminPool.query(
    `update person_data_key set escrow_wrapped_key = decode(repeat('ab', 544), 'hex')
      where key_id = $1`,
    [damaged.keyId],
  );
  const after = on(new DevelopmentKeyPort(ROOT_2));
  await recoverFromEscrow(holders, after.keys, after.canary, privateKey);
  return { after, damaged, copy: rows[0]?.copy };
}

const audit = new AuditWriter();
const mark = (services: ReturnType<typeof on>, keyId: string) =>
  markKeyLost(holders, services.keys, audit, { keyId, reason: 'escrow copy damaged' });

describe('a key that cannot be recovered', () => {
  it('stops the proof until it is marked lost, which is audited and is not an erasure', async () => {
    const { after, damaged } = await partlyRecovered();
    await expect(proveKeys(holders, after.keys, after.canary)).rejects.toMatchObject({
      reason: CRYPTO_ERROR_REASONS.unknownWrappingKey,
    });

    await expect(mark(after, damaged.keyId)).resolves.toBe(true);

    await expect(proveKeys(holders, after.keys, after.canary)).resolves.toEqual({
      wrappingKeys: 1,
      lost: 1,
    });
    for (const read of [
      firstKey(after, HOLDER_A, PERSON_1),
      holders.run(HOLDER_A, (tx) => after.keys.byKeyId(tx, damaged.keyId, PERSON_1)),
    ]) {
      await expect(read).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyLost });
    }
    const { rows } = await postgres.adminPool.query(
      `select a.action, a.record_id, k.lost_reason, k.wrapped_key is not null as kept
         from audit_event a join person_data_key k on k.key_id = a.record_id
        where a.action = 'keys.person_data_key_lost'`,
    );
    expect(rows).toEqual([
      {
        action: 'keys.person_data_key_lost',
        record_id: damaged.keyId,
        lost_reason: 'escrow copy damaged',
        kept: true,
      },
    ]);
    await expect(mark(after, damaged.keyId)).resolves.toBe(false);
  });

  it('comes back when its copy is found', async () => {
    const { after, damaged, copy } = await partlyRecovered();
    await mark(after, damaged.keyId);
    await postgres.adminPool.query(
      'update person_data_key set escrow_wrapped_key = $2 where key_id = $1',
      [damaged.keyId, copy],
    );

    await expect(
      recoverFromEscrow(holders, after.keys, after.canary, privateKey, { evenIfCanaryOpens: true }),
    ).resolves.toEqual({ recovered: 1, alreadyOpen: 2, lost: 0, left: [] });
    await expect(firstKey(after, HOLDER_A, PERSON_1)).resolves.toEqual(damaged);
  });

  it('is never a key that opens', async () => {
    const services = on(new DevelopmentKeyPort(ROOT_1));
    await plant(services);
    const healthy = await firstKey(services, HOLDER_A, PERSON_1);

    await expect(mark(services, healthy.keyId)).rejects.toThrow('not lost');
  });

  it('is not presumed for a whole wrapping key from one damaged row', async () => {
    const services = on(new DevelopmentKeyPort(ROOT_1));
    await plant(services);
    await firstKey(services, HOLDER_A, PERSON_1);
    await firstKey(services, HOLDER_A, PERSON_2);
    // The first key in sample order no longer opens; the second does.
    await postgres.adminPool.query(
      `update person_data_key set wrapped_key = decode(repeat('cd', 60), 'hex')
        where key_id = (select key_id from person_data_key
                         where owner_org_id = $1 order by key_id limit 1)`,
      [HOLDER_A],
    );

    await expect(proveKeys(holders, services.keys, services.canary)).resolves.toEqual({
      wrappingKeys: 1,
      lost: 0,
    });
  });
});

describe('a store that already works', () => {
  it('is left alone by a recovery, unless the operator insists', async () => {
    const services = on(new DevelopmentKeyPort(ROOT_1));
    await plant(services);
    await firstKey(services, HOLDER_A, PERSON_1);
    const before = await stored();

    await expect(
      recoverFromEscrow(holders, services.keys, services.canary, privateKey),
    ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.recoveryNotNeeded });
    await expect(
      recoverFromEscrow(holders, services.keys, services.canary, privateKey, {
        evenIfCanaryOpens: true,
      }),
    ).resolves.toEqual({ recovered: 0, alreadyOpen: 2, lost: 0, left: [] });
    await expect(stored()).resolves.toEqual(before);
  });
});

describe('erasure', () => {
  it('destroys a lost key too', async () => {
    const { after, damaged } = await partlyRecovered();
    await mark(after, damaged.keyId);

    await expect(holders.run(HOLDER_A, (tx) => after.keys.destroy(tx, PERSON_1))).resolves.toBe(
      'destroyed',
    );
    await expect(firstKey(after, HOLDER_A, PERSON_1)).rejects.toMatchObject({
      reason: CRYPTO_ERROR_REASONS.dataKeyDestroyed,
    });
  });

  it('removes the escrow copy with the key', async () => {
    const services = on(new DevelopmentKeyPort(ROOT_1));
    await firstKey(services, HOLDER_A, PERSON_1);
    await expect(holders.run(HOLDER_A, (tx) => services.keys.destroy(tx, PERSON_1))).resolves.toBe(
      'destroyed',
    );
    await expect(stored()).resolves.toEqual([
      { subject_id: PERSON_1, wrapped_key: null, escrow_wrapped_key: null },
    ]);
    const { rows } = await holders.run(HOLDER_A, (tx) =>
      tx.execute(sql`select escrow_key_id from person_data_key`),
    );
    expect(rows).toEqual([{ escrow_key_id: null }]);
  });
});
