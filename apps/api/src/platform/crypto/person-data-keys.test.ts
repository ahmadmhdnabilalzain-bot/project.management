import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryPersonDataKeyStore,
  transactionForTenant,
} from '../../../test/support/person-data-key-fakes.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { DevelopmentKeyPort } from './development-key-port.js';
import { PersonKeyUpkeep } from './person-key-upkeep.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const PERSON_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSON_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ROOT_1 = new Uint8Array(32).fill(5);
const ROOT_2 = new Uint8Array(32).fill(6);

function setup(keyPort = new DevelopmentKeyPort(ROOT_1)) {
  const store = new InMemoryPersonDataKeyStore();
  const info = vi.fn();
  let counter = 0;
  const keys = new PersonKeyUpkeep(
    keyPort,
    store,
    { info, debug: vi.fn() },
    { newKeyId: () => `00000000-0000-4000-9000-${String((counter += 1)).padStart(12, '0')}` },
  );
  return { keys, store, info, keyPort, tx: transactionForTenant(TENANT) };
}

async function reasonOf(action: Promise<unknown>): Promise<string> {
  try {
    await action;
  } catch (error) {
    if (error instanceof CryptoError) {
      return error.reason;
    }
    throw error;
  }
  return 'no error';
}

describe('PersonDataKeys', () => {
  it('asks before it wraps a new key, and stores nothing when refused', async () => {
    const { store, keyPort, tx } = setup();
    const refusal = new CryptoError(CRYPTO_ERROR_REASONS.keyStoreNotProven, 'not yet');
    const keys = new PersonKeyUpkeep(
      keyPort,
      store,
      { info: vi.fn(), debug: vi.fn() },
      {
        beforeNewKey: () => {
          throw refusal;
        },
      },
    );
    const wrap = vi.spyOn(keyPort, 'wrapDataKey');

    await expect(keys.forSubject(tx, PERSON_A)).rejects.toBe(refusal);
    expect(wrap).not.toHaveBeenCalled();
    expect(store.rows).toHaveLength(0);
  });

  it('does not mark a key whose bytes changed since they were read', async () => {
    const { keys, store, tx } = setup();
    const { keyId } = await keys.forSubject(tx, PERSON_A);

    await expect(store.markLost(tx, keyId, 'damaged', new Uint8Array([1]))).resolves.toBe(false);
  });

  it('creates a key lazily on first use and returns the same key afterwards', async () => {
    const { keys, store, tx } = setup();
    expect(store.rows).toHaveLength(0);

    const first = await keys.forSubject(tx, PERSON_A);
    const second = await keys.forSubject(tx, PERSON_A);

    expect(store.rows).toHaveLength(1);
    expect(first.keyId).toBe(second.keyId);
    expect(first.keyMaterial).toHaveLength(32);
    expect(second.keyMaterial).toEqual(first.keyMaterial);
  });

  it('gives each person their own key', async () => {
    const { keys, tx } = setup();

    const a = await keys.forSubject(tx, PERSON_A);
    const b = await keys.forSubject(tx, PERSON_B);

    expect(a.keyId).not.toBe(b.keyId);
    expect(a.keyMaterial).not.toEqual(b.keyMaterial);
  });

  it('stores the key wrapped, never in the clear', async () => {
    const { keys, store, tx } = setup();

    const key = await keys.forSubject(tx, PERSON_A);
    const stored = store.rows[0]?.wrapped;

    expect(stored?.wrappingKeyId).toMatch(/^dev:/);
    expect(Buffer.from(stored?.bytes ?? []).includes(Buffer.from(key.keyMaterial))).toBe(false);
  });

  it('finds the key an envelope names by its id', async () => {
    const { keys, tx } = setup();
    const created = await keys.forSubject(tx, PERSON_A);

    expect((await keys.byKeyId(tx, created.keyId, PERSON_A)).keyMaterial).toEqual(
      created.keyMaterial,
    );
  });

  it('reports an unknown or malformed key id as not found', async () => {
    const { keys, tx } = setup();

    expect(await reasonOf(keys.byKeyId(tx, '99999999-9999-4999-8999-999999999999', PERSON_A))).toBe(
      CRYPTO_ERROR_REASONS.dataKeyNotFound,
    );
    expect(await reasonOf(keys.byKeyId(tx, "x'; drop table person_data_key; --", PERSON_A))).toBe(
      CRYPTO_ERROR_REASONS.dataKeyNotFound,
    );
  });

  it('refuses a subject that is not a UUID', async () => {
    const { keys, tx } = setup();

    for (const action of [
      keys.forSubject(tx, 'not-a-uuid'),
      keys.destroy(tx, 'not-a-uuid'),
      keys.rotate(tx, 'not-a-uuid'),
      keys.rewrap(tx, 'not-a-uuid'),
    ]) {
      expect(await reasonOf(action)).toBe(CRYPTO_ERROR_REASONS.invalidSubject);
    }
  });

  it('refuses a transaction that names no holding organisation', async () => {
    const unheld = transactionForTenant('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null);
    const keys = new PersonKeyUpkeep(
      new DevelopmentKeyPort(new Uint8Array(32).fill(1)),
      new InMemoryPersonDataKeyStore(),
      { info: vi.fn(), debug: vi.fn() },
    );
    await expect(
      keys.forSubject(unheld, '11111111-1111-4111-8111-111111111111'),
    ).rejects.toMatchObject({ reason: CRYPTO_ERROR_REASONS.holderNotBound });
  });

  it('refuses a transaction that is not bound to a tenant', async () => {
    const { keys, store } = setup();

    expect(await reasonOf(keys.forSubject(transactionForTenant(null), PERSON_A))).toBe(
      CRYPTO_ERROR_REASONS.tenantNotBound,
    );
    expect(store.rows).toHaveLength(0);
  });

  it('survives two first uses racing: both get the winner key and one row exists', async () => {
    const { keys, store, tx } = setup();

    const [one, two] = await Promise.all([
      keys.forSubject(tx, PERSON_A),
      keys.forSubject(tx, PERSON_A),
    ]);

    expect(store.rows).toHaveLength(1);
    expect(one.keyMaterial).toEqual(two.keyMaterial);
  });

  it('refuses a wrapped key that was copied onto another person', async () => {
    const { keys, store, tx } = setup();
    await keys.forSubject(tx, PERSON_A);
    await keys.forSubject(tx, PERSON_B);
    const [a, b] = store.rows;
    if (a === undefined || b === undefined) {
      throw new Error('rows missing');
    }
    store.rows = [a, { ...b, wrapped: a.wrapped }];

    expect(await reasonOf(keys.forSubject(tx, PERSON_B))).toBe(CRYPTO_ERROR_REASONS.unwrapFailed);
  });

  it('refuses a key wrapped for another tenant', async () => {
    const { keys, tx } = setup();
    await keys.forSubject(tx, PERSON_A);

    expect(
      await reasonOf(
        keys.forSubject(transactionForTenant('22222222-2222-4222-8222-222222222222'), PERSON_A),
      ),
    ).toBe(CRYPTO_ERROR_REASONS.unwrapFailed);
  });

  it('refuses a key wrapped for another version of the same person', async () => {
    const { keys, store, tx } = setup();
    const first = await keys.forSubject(tx, PERSON_A);
    const { keyId } = await keys.rotate(tx, PERSON_A);
    const [old, current] = store.rows;
    if (old === undefined || current === undefined) {
      throw new Error('rows missing');
    }
    store.rows = [old, { ...current, wrapped: old.wrapped }];

    expect([old.keyId, current.keyId]).toEqual([first.keyId, keyId]);
    expect(await reasonOf(keys.byKeyId(tx, keyId, PERSON_A))).toBe(
      CRYPTO_ERROR_REASONS.unwrapFailed,
    );
  });

  it("refuses another person's key, before and after that person is erased", async () => {
    const { keys, tx } = setup();
    const theirs = await keys.forSubject(tx, PERSON_B);

    expect(await reasonOf(keys.byKeyId(tx, theirs.keyId, PERSON_A))).toBe(
      CRYPTO_ERROR_REASONS.dataKeySubjectMismatch,
    );
    await keys.destroy(tx, PERSON_B);
    expect(await reasonOf(keys.byKeyId(tx, theirs.keyId, PERSON_A))).toBe(
      CRYPTO_ERROR_REASONS.dataKeySubjectMismatch,
    );
  });

  it('lists who still has a live key under a wrapping key', async () => {
    const { keys, store, tx } = setup();
    await keys.forSubject(tx, PERSON_A);
    await keys.forSubject(tx, PERSON_B);
    const root = store.rows[0]?.wrapped?.wrappingKeyId ?? '';

    expect(await keys.subjectsWrappedBy(tx, root)).toEqual([PERSON_A, PERSON_B].sort());
    await keys.destroy(tx, PERSON_A);
    expect(await keys.subjectsWrappedBy(tx, root)).toEqual([PERSON_B]);
    expect(await keys.subjectsWrappedBy(tx, 'dev:unknown')).toEqual([]);
  });

  describe('data-key rotation', () => {
    it('makes a new current key, keeps the old version readable by its id, and uses the new one for new values', async () => {
      const { keys, store, tx } = setup();
      const first = await keys.forSubject(tx, PERSON_A);

      const { keyId } = await keys.rotate(tx, PERSON_A);

      expect(keyId).not.toBe(first.keyId);
      expect((await keys.forSubject(tx, PERSON_A)).keyId).toBe(keyId);
      expect((await keys.byKeyId(tx, first.keyId, PERSON_A)).keyMaterial).toEqual(
        first.keyMaterial,
      );
      expect(store.rows.filter((row) => row.isCurrent)).toHaveLength(1);
      expect(store.rows).toHaveLength(2);
    });

    it('gives a person with no key their first key', async () => {
      const { keys, store, tx } = setup();

      const { keyId } = await keys.rotate(tx, PERSON_A);

      expect(store.rows).toHaveLength(1);
      expect((await keys.forSubject(tx, PERSON_A)).keyId).toBe(keyId);
    });

    it('refuses an erased person', async () => {
      const { keys, tx } = setup();
      await keys.forSubject(tx, PERSON_A);
      await keys.destroy(tx, PERSON_A);

      expect(await reasonOf(keys.rotate(tx, PERSON_A))).toBe(CRYPTO_ERROR_REASONS.dataKeyDestroyed);
    });

    it('logs the retired and the new key id, never key material', async () => {
      const { keys, info, tx } = setup();
      const first = await keys.forSubject(tx, PERSON_A);

      const { keyId } = await keys.rotate(tx, PERSON_A);

      const logged = JSON.stringify(info.mock.calls);
      expect(logged).toContain(first.keyId);
      expect(logged).toContain(keyId);
      expect(logged).not.toContain(Buffer.from(first.keyMaterial).toString('hex'));
    });
  });

  describe('master-key rotation (re-wrap)', () => {
    it('after rotating the root, old keys still unwrap and a re-wrap moves them to the new root', async () => {
      const store = new InMemoryPersonDataKeyStore();
      const tx = transactionForTenant(TENANT);
      const logger = { info: vi.fn(), debug: vi.fn() };
      const before = new PersonKeyUpkeep(new DevelopmentKeyPort(ROOT_1), store, logger);
      const original = await before.forSubject(tx, PERSON_A);
      await before.rotate(tx, PERSON_A);
      const rootA = new DevelopmentKeyPort(ROOT_1).wrappingKeyId;
      const rootB = new DevelopmentKeyPort(ROOT_2).wrappingKeyId;

      const after = new PersonKeyUpkeep(new DevelopmentKeyPort(ROOT_2, [ROOT_1]), store, logger);

      expect((await after.byKeyId(tx, original.keyId, PERSON_A)).keyMaterial).toEqual(
        original.keyMaterial,
      );
      expect(store.rows.map((row) => row.wrapped?.wrappingKeyId)).toEqual([rootA, rootA]);

      expect(await after.rewrap(tx, PERSON_A)).toBe(2);

      expect(store.rows.map((row) => row.wrapped?.wrappingKeyId)).toEqual([rootB, rootB]);
      expect((await after.byKeyId(tx, original.keyId, PERSON_A)).keyMaterial).toEqual(
        original.keyMaterial,
      );
      expect(await after.rewrap(tx, PERSON_A)).toBe(0);
    });

    it('once re-wrapped, the retired root can be dropped; before that, dropping it fails closed', async () => {
      const store = new InMemoryPersonDataKeyStore();
      const tx = transactionForTenant(TENANT);
      const logger = { info: vi.fn(), debug: vi.fn() };
      const first = await new PersonKeyUpkeep(
        new DevelopmentKeyPort(ROOT_1),
        store,
        logger,
      ).forSubject(tx, PERSON_A);
      const withoutRetired = new PersonKeyUpkeep(new DevelopmentKeyPort(ROOT_2), store, logger);

      expect(await reasonOf(withoutRetired.byKeyId(tx, first.keyId, PERSON_A))).toBe(
        CRYPTO_ERROR_REASONS.unknownWrappingKey,
      );

      await new PersonKeyUpkeep(new DevelopmentKeyPort(ROOT_2, [ROOT_1]), store, logger).rewrap(
        tx,
        PERSON_A,
      );

      expect((await withoutRetired.byKeyId(tx, first.keyId, PERSON_A)).keyMaterial).toEqual(
        first.keyMaterial,
      );
    });

    it('does nothing for an erased or unknown person and skips a destroyed version', async () => {
      const { keys, tx } = setup();
      await keys.forSubject(tx, PERSON_A);
      await keys.destroy(tx, PERSON_A);

      expect(await keys.rewrap(tx, PERSON_A)).toBe(0);
      expect(await keys.rewrap(tx, PERSON_B)).toBe(0);
    });

    it('logs which wrapping key a data key moved from and to, never key material', async () => {
      const store = new InMemoryPersonDataKeyStore();
      const tx = transactionForTenant(TENANT);
      const info = vi.fn();
      const logger = { info, debug: vi.fn() };
      const key = await new PersonKeyUpkeep(
        new DevelopmentKeyPort(ROOT_1),
        store,
        logger,
      ).forSubject(tx, PERSON_A);

      await new PersonKeyUpkeep(new DevelopmentKeyPort(ROOT_2, [ROOT_1]), store, logger).rewrap(
        tx,
        PERSON_A,
      );

      const logged = JSON.stringify(info.mock.calls);
      expect(logged).toContain('fromWrappingKeyId');
      expect(logged).not.toContain(Buffer.from(key.keyMaterial).toString('hex'));
    });
  });

  describe('crypto-shredding', () => {
    it('destroys the wrapped key, keeps a tombstone and says so', async () => {
      const { keys, store, tx } = setup();
      await keys.forSubject(tx, PERSON_A);

      expect(await keys.destroy(tx, PERSON_A)).toBe('destroyed');

      expect(store.rows[0]?.wrapped).toBeNull();
      expect(store.rows[0]?.destroyedAt).not.toBeNull();
    });

    it('destroys a live earlier key when the person has no current one, and the fake agrees', async () => {
      const { keys, store, tx } = setup();
      const first = await keys.forSubject(tx, PERSON_A);
      await store.retireCurrent(tx, PERSON_A, first.keyId);

      expect(await keys.destroy(tx, PERSON_A)).toBe('destroyed');

      expect(store.rows.every((row) => row.wrapped === null)).toBe(true);
      expect(store.rows.filter((row) => row.isCurrent)).toHaveLength(1);
    });

    it('destroys every version of the person, and only that person', async () => {
      const { keys, store, tx } = setup();
      const first = await keys.forSubject(tx, PERSON_A);
      await keys.rotate(tx, PERSON_A);
      await keys.rotate(tx, PERSON_A);
      const other = await keys.forSubject(tx, PERSON_B);

      expect(await keys.destroy(tx, PERSON_A)).toBe('destroyed');

      expect(store.rows.filter((row) => row.subjectId === PERSON_A)).toHaveLength(3);
      expect(
        store.rows
          .filter((row) => row.subjectId === PERSON_A)
          .every((row) => row.wrapped === null && row.destroyedAt !== null),
      ).toBe(true);
      expect(await reasonOf(keys.byKeyId(tx, first.keyId, PERSON_A))).toBe(
        CRYPTO_ERROR_REASONS.dataKeyDestroyed,
      );
      expect((await keys.forSubject(tx, PERSON_B)).keyMaterial).toEqual(other.keyMaterial);
    });

    it('is idempotent', async () => {
      const { keys, tx } = setup();
      await keys.forSubject(tx, PERSON_A);

      expect(await keys.destroy(tx, PERSON_A)).toBe('destroyed');
      expect(await keys.destroy(tx, PERSON_A)).toBe('already_destroyed');
    });

    it('fails closed for a person who has no key yet: erasure writes a tombstone, and no key can be created for them afterwards', async () => {
      const { keys, store, tx } = setup();

      expect(await keys.destroy(tx, PERSON_B)).toBe('tombstoned_without_key');

      expect(store.rows[0]?.destroyedAt).not.toBeNull();
      expect(await reasonOf(keys.forSubject(tx, PERSON_B))).toBe(
        CRYPTO_ERROR_REASONS.dataKeyDestroyed,
      );
      expect(await keys.destroy(tx, PERSON_B)).toBe('already_destroyed');
    });

    it('makes the key unreadable by id and by subject, and never mints a new key for an erased person', async () => {
      const { keys, store, tx } = setup();
      const created = await keys.forSubject(tx, PERSON_A);
      await keys.destroy(tx, PERSON_A);

      expect(await reasonOf(keys.byKeyId(tx, created.keyId, PERSON_A))).toBe(
        CRYPTO_ERROR_REASONS.dataKeyDestroyed,
      );
      expect(await reasonOf(keys.forSubject(tx, PERSON_A))).toBe(
        CRYPTO_ERROR_REASONS.dataKeyDestroyed,
      );
      expect(store.rows).toHaveLength(1);
    });
  });

  it('logs key ids and the subject id on create and destroy, and never key material', async () => {
    const { keys, info, tx } = setup();

    const key = await keys.forSubject(tx, PERSON_A);
    await keys.destroy(tx, PERSON_A);
    await keys.destroy(tx, PERSON_A);

    const logged = JSON.stringify(info.mock.calls);
    expect(logged).toContain(key.keyId);
    expect(logged).not.toContain(Buffer.from(key.keyMaterial).toString('hex'));
    expect(logged).not.toContain(Buffer.from(key.keyMaterial).toString('base64'));
    expect(info).toHaveBeenCalledTimes(2);
  });
});

describe('a person whose current key is lost', () => {
  async function lostCurrent() {
    const context = setup();
    const lost = await context.keys.forSubject(context.tx, PERSON_A);
    const row = context.store.rows[0];
    if (row?.wrapped === null || row === undefined) throw new Error('no stored key');
    await context.store.markLost(context.tx, lost.keyId, 'damaged', row.wrapped.bytes);
    return { ...context, lost };
  }

  it('gets no new key from a use of the person’s data', async () => {
    const { keys, tx } = await lostCurrent();

    expect(await reasonOf(keys.forSubject(tx, PERSON_A))).toBe(CRYPTO_ERROR_REASONS.dataKeyLost);
  });

  it('gets a new key version from a rotation, and the lost row stays lost', async () => {
    const { keys, store, tx, lost } = await lostCurrent();

    const next = await keys.rotate(tx, PERSON_A);

    expect(next.keyId).not.toBe(lost.keyId);
    expect((await keys.forSubject(tx, PERSON_A)).keyId).toBe(next.keyId);
    expect(store.rows.map((row) => [row.keyId, row.isCurrent, row.lostAt !== null])).toEqual([
      [lost.keyId, false, true],
      [next.keyId, true, false],
    ]);
    expect(await reasonOf(keys.byKeyId(tx, lost.keyId, PERSON_A))).toBe(
      CRYPTO_ERROR_REASONS.dataKeyLost,
    );
  });
});
