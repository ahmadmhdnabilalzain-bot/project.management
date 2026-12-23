import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { hashState } from '../src/platform/audit/canonical-json.js';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from '../src/platform/crypto/crypto.errors.js';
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
import { KeyProof, proveInstallationKeys } from '../src/platform/crypto/key-proof.js';
import { markKeyLost, unmarkKeyLost } from '../src/platform/crypto/mark-key-lost.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { wrapContext } from '../src/platform/crypto/person-key-material.js';
import { proveHeldKeys, proveKeys } from '../src/platform/crypto/prove-keys.js';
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

const STORE_ID = 'the-new-store';
const INTO = { storeId: STORE_ID, confirmedStoreId: STORE_ID };
const AGAIN = { storeId: STORE_ID, evenIfCanaryOpens: true };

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
  it('moves nothing into a store the operator has not named', async () => {
    const before = on(new DevelopmentKeyPort(ROOT_1));
    await plant(before);
    await firstKey(before, HOLDER_A, PERSON_1);
    const rows = await stored();

    const throwaway = on(new DevelopmentKeyPort(ROOT_2));
    for (const target of [
      { storeId: STORE_ID },
      { storeId: STORE_ID, confirmedStoreId: 'another' },
    ]) {
      await expect(
        recoverFromEscrow(holders, throwaway.keys, throwaway.canary, privateKey, target),
      ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.recoveryNotConfirmed });
    }
    await expect(stored()).resolves.toEqual(rows);
  });

  it('brings back every holder’s keys', async () => {
    const before = on(new DevelopmentKeyPort(ROOT_1));
    await plant(before);
    const first = await firstKey(before, HOLDER_A, PERSON_1);
    const second = await firstKey(before, HOLDER_B, PERSON_2);

    const after = on(new DevelopmentKeyPort(ROOT_2));
    await expect(
      recoverFromEscrow(holders, after.keys, after.canary, privateKey, INTO),
    ).resolves.toEqual({
      recovered: 3,
      alreadyOpen: 0,
      lost: 0,
      left: [],
    });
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
    await expect(
      recoverFromEscrow(holders, after.keys, after.canary, privateKey, INTO),
    ).resolves.toEqual({
      recovered: 2,
      alreadyOpen: 0,
      lost: 0,
      left: [damaged.keyId],
    });
    await expect(firstKey(after, HOLDER_B, PERSON_2)).resolves.toBeDefined();
  });

  it('changes nothing without a canary, and says what to do', async () => {
    await firstKey(on(new DevelopmentKeyPort(ROOT_1)), HOLDER_A, PERSON_1);
    const before = await stored();

    const after = on(new DevelopmentKeyPort(ROOT_2));
    const recovery = recoverFromEscrow(holders, after.keys, after.canary, privateKey, INTO);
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
  await recoverFromEscrow(holders, after.keys, after.canary, privateKey, INTO);
  return { after, damaged, copy: rows[0]?.copy };
}

const sealed = () => new CryptoError(CRYPTO_ERROR_REASONS.keyStoreSealed, 'sealed');
const proveHeld = (services: ReturnType<typeof on>) => proveHeldKeys(holders, services.keys);

const audit = new AuditWriter();
/** The proof the API asks for before it makes a person key, over the store of `services`. */
const proofFor = ({ keys }: ReturnType<typeof on>) =>
  new KeyProof(
    true,
    () => proveInstallationKeys(database, keys, new ColumnEncryption(keys, quiet)),
    { warn: vi.fn(), error: vi.fn() },
  );
const marked = { marked: true, newKeyId: null };
const nothing = { marked: false, newKeyId: null };
/** The chain keeps a hash of the event's state, which names the new key. */
const replaced = (lost: string, next: string) => ({
  record_id: lost,
  after_hash: hashState({ newKeyId: next }),
});
const replacementsOf = async (lost: string) => {
  const { rows } = await postgres.adminPool.query<{ record_id: string; after_hash: string }>(
    `select record_id, after_hash from audit_event
      where action = 'keys.person_data_key_replaced' and record_id = $1`,
    [lost],
  );
  return rows;
};
const mark = (
  services: ReturnType<typeof on>,
  keyId: string,
  versionGone = true,
  newVersion = false,
) =>
  markKeyLost(
    holders,
    services.keys,
    services.canary,
    audit,
    { keyId, reason: 'escrow copy damaged', versionGone, newVersion },
    proofFor(services),
  );

describe('a key that cannot be recovered', () => {
  it('stops the proof until it is marked lost, which is audited and is not an erasure', async () => {
    const { after, damaged } = await partlyRecovered();
    await expect(proveKeys(holders, after.keys, after.canary)).rejects.toMatchObject({
      reason: CRYPTO_ERROR_REASONS.unknownWrappingKey,
    });

    await expect(mark(after, damaged.keyId)).resolves.toEqual(marked);

    await expect(proveKeys(holders, after.keys, after.canary)).resolves.toEqual({
      wrappingKeys: 1,
      lost: 1,
    });
    for (const read of [
      () => firstKey(after, HOLDER_A, PERSON_1),
      () => holders.run(HOLDER_A, (tx) => after.keys.byKeyId(tx, damaged.keyId, PERSON_1)),
    ]) {
      await expect(read()).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyLost });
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
    await expect(mark(after, damaged.keyId)).resolves.toEqual(nothing);
  });

  it('is replaced by a new key version only when the operator asks, once, and audited', async () => {
    const { after, damaged, copy } = await partlyRecovered();
    await mark(after, damaged.keyId);

    const first = await mark(after, damaged.keyId, true, true);
    await expect(mark(after, damaged.keyId, true, true)).resolves.toEqual(nothing);

    const next = await firstKey(after, HOLDER_A, PERSON_1);
    expect(next.keyId).not.toBe(damaged.keyId);
    expect(first).toEqual({ marked: false, newKeyId: next.keyId });
    const read = () =>
      holders.run(HOLDER_A, (tx) => after.keys.byKeyId(tx, damaged.keyId, PERSON_1));
    await expect(read()).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.dataKeyLost });
    const { rows } = await postgres.adminPool.query(
      `select record_id from audit_event
        where action = 'keys.person_data_key_replaced' and record_id = $1`,
      [damaged.keyId],
    );
    expect(rows).toEqual([{ record_id: damaged.keyId }]);

    // A copy found later still opens what the old version sealed; the new version stays current.
    await postgres.adminPool.query(
      'update person_data_key set escrow_wrapped_key = $2 where key_id = $1',
      [damaged.keyId, copy],
    );
    await recoverFromEscrow(holders, after.keys, after.canary, privateKey, AGAIN);
    await expect(read()).resolves.toEqual(damaged);
    await expect(firstKey(after, HOLDER_A, PERSON_1)).resolves.toEqual(next);
  });

  it('gets no replacement while the key store is not proven, and the mark stays', async () => {
    const { after, damaged } = await partlyRecovered();
    await postgres.adminPool.query(
      `update person_data_key set wrapped_key = decode(repeat('cd', 60), 'hex') where subject_id = $1`,
      [PERSON_2],
    );

    const refusal: unknown = await mark(after, damaged.keyId, true, true).catch(
      (error: unknown) => error,
    );
    expect(refusal).toMatchObject({ reason: CRYPTO_ERROR_REASONS.keyStoreNotProven });
    expect(String(refusal)).toContain('No new key version is made');
    expect((await stored()).filter((row) => row.subject_id === PERSON_1)).toHaveLength(1);
    await expect(replacementsOf(damaged.keyId)).resolves.toEqual([]);
    await expect(mark(after, damaged.keyId)).resolves.toEqual(nothing);
  });

  it('says that no new version was made for an earlier version', async () => {
    const before = on(new DevelopmentKeyPort(ROOT_1));
    await plant(before);
    const earlier = await firstKey(before, HOLDER_A, PERSON_1);
    await holders.run(HOLDER_A, (tx) => before.keys.rotate(tx, PERSON_1));
    await postgres.adminPool.query(
      `update person_data_key set wrapped_key = decode(repeat('cd', 60), 'hex') where key_id = $1`,
      [earlier.keyId],
    );

    await expect(mark(before, earlier.keyId, true, true)).resolves.toEqual(marked);
    await expect(replacementsOf(earlier.keyId)).resolves.toEqual([]);
  });

  it('is replaced once by two runs side by side, with one audit event', async () => {
    const { after, damaged } = await partlyRecovered();
    await mark(after, damaged.keyId);
    // Both runs wrap their new key before either stores one.
    const port = new DevelopmentKeyPort(ROOT_2);
    const wrap = port.wrapDataKey.bind(port);
    let waiting = 0;
    let release = (): void => undefined;
    const both = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(port, 'wrapDataKey').mockImplementation(async (keyMaterial, context) => {
      waiting += 1;
      if (waiting === 2) release();
      await both;
      return wrap(keyMaterial, context);
    });
    const services = on(port);

    const results = await Promise.all([
      mark(services, damaged.keyId, true, true),
      mark(services, damaged.keyId, true, true),
    ]);

    const next = await firstKey(after, HOLDER_A, PERSON_1);
    expect(results.map((result) => result.newKeyId).sort()).toEqual([next.keyId, null].sort());
    await expect(replacementsOf(damaged.keyId)).resolves.toEqual([
      replaced(damaged.keyId, next.keyId),
    ]);
  });

  it('comes back when its copy is found', async () => {
    const { after, damaged, copy } = await partlyRecovered();
    await mark(after, damaged.keyId);
    await postgres.adminPool.query(
      'update person_data_key set escrow_wrapped_key = $2 where key_id = $1',
      [damaged.keyId, copy],
    );

    await expect(
      recoverFromEscrow(holders, after.keys, after.canary, privateKey, AGAIN),
    ).resolves.toEqual({ recovered: 1, alreadyOpen: 2, lost: 0, left: [] });
    await expect(firstKey(after, HOLDER_A, PERSON_1)).resolves.toEqual(damaged);
  });

  it('is never a key that opens', async () => {
    const services = on(new DevelopmentKeyPort(ROOT_1));
    await plant(services);
    const healthy = await firstKey(services, HOLDER_A, PERSON_1);

    await expect(mark(services, healthy.keyId)).rejects.toThrow('not lost');
  });

  it('is not marked when the store lacks its master key version', async () => {
    const older = on(new DevelopmentKeyPort(ROOT_1));
    await plant(older);
    const newer = await firstKey(on(new DevelopmentKeyPort(ROOT_2, [ROOT_1])), HOLDER_A, PERSON_1);

    await expect(mark(older, newer.keyId, false)).rejects.toMatchObject({
      reason: CRYPTO_ERROR_REASONS.wrappingKeyNotInStore,
    });
  });

  it('is not marked by the store itself: the condition on the wrapped bytes', async () => {
    const services = on(new DevelopmentKeyPort(ROOT_1));
    const { keyId } = await firstKey(services, HOLDER_A, PERSON_1);
    const store = new DrizzlePersonDataKeyStore();

    await expect(
      holders.run(HOLDER_A, (tx) => store.markLost(tx, keyId, 'stale', new Uint8Array([1]))),
    ).resolves.toBe(false);
  });

  it('is not marked when the store is the wrong one', async () => {
    const services = on(new DevelopmentKeyPort(ROOT_1));
    await plant(services);
    const healthy = await firstKey(services, HOLDER_A, PERSON_1);

    await expect(mark(on(new DevelopmentKeyPort(ROOT_2)), healthy.keyId)).rejects.toThrow(
      'wrong store',
    );
    await expect(firstKey(services, HOLDER_A, PERSON_1)).resolves.toEqual(healthy);
  });

  it('is not marked without a canary, or while the store is sealed', async () => {
    const services = on(new DevelopmentKeyPort(ROOT_1));
    const key = await firstKey(services, HOLDER_A, PERSON_1);
    await expect(mark(services, key.keyId)).rejects.toMatchObject({
      reason: CRYPTO_ERROR_REASONS.canaryMissing,
    });

    await plant(services);
    // The canary opens and the store is sealed right after: the person's key says nothing.
    const port = new DevelopmentKeyPort(ROOT_1);
    const unwrap = port.unwrapDataKey.bind(port);
    vi.spyOn(port, 'unwrapDataKey').mockImplementation((wrapped, context) =>
      context.includes(`:subject:${PERSON_1}:`)
        ? Promise.reject(sealed())
        : unwrap(wrapped, context),
    );
    // One after the other: a second one started early could reject before anyone listens to it.
    for (const attempt of [() => mark(on(port), key.keyId), () => proveHeld(on(port))]) {
      const error: unknown = await attempt().then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(error).toMatchObject({ message: 'sealed' });
    }
    await expect(proveKeys(holders, services.keys, services.canary)).resolves.toMatchObject({
      lost: 0,
    });
  });

  it('is unmarked once it opens again, with its audit event', async () => {
    const { after, damaged, copy } = await partlyRecovered();
    await mark(after, damaged.keyId);
    const unmark = () => unmarkKeyLost(holders, after.keys, audit, damaged.keyId);
    await expect(unmark()).rejects.toThrow('the mark stays');

    // As a restored row would: bytes that open under the store in front of the database.
    const wrapped = await new DevelopmentKeyPort(ROOT_2).wrapDataKey(
      damaged.keyMaterial,
      wrapContext(TENANT, PERSON_1, damaged.keyId),
    );
    expect(copy).toBeDefined();
    await postgres.adminPool.query(
      'update person_data_key set wrapped_key = $2, wrapping_key_id = $3 where key_id = $1',
      [damaged.keyId, Buffer.from(wrapped.bytes), wrapped.wrappingKeyId],
    );

    await expect(unmark()).resolves.toBe(true);
    await expect(firstKey(after, HOLDER_A, PERSON_1)).resolves.toEqual(damaged);
    await expect(unmark()).resolves.toBe(false);
    const { rowCount } = await postgres.adminPool.query(
      `select 1 from audit_event where action = 'keys.person_data_key_lost_cleared'`,
    );
    expect(rowCount).toBe(1);
  });

  it('fails the proof for one damaged row, however many others open', async () => {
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

    await expect(proveKeys(holders, services.keys, services.canary)).rejects.toThrow(
      '1 of 3 sample keys',
    );
  });
});

describe('a store that already works', () => {
  it('is left alone by a recovery, unless the operator insists', async () => {
    const services = on(new DevelopmentKeyPort(ROOT_1));
    await plant(services);
    await firstKey(services, HOLDER_A, PERSON_1);
    const before = await stored();

    await expect(
      recoverFromEscrow(holders, services.keys, services.canary, privateKey, INTO),
    ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.recoveryNotNeeded });
    await expect(
      recoverFromEscrow(holders, services.keys, services.canary, privateKey, AGAIN),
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
