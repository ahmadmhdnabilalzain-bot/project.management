import { describe, expect, it, vi } from 'vitest';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { DevelopmentKeyPort } from './development-key-port.js';
import { PersonDataKeys } from './person-data-keys.js';
import {
  InMemoryPersonDataKeyStore,
  transactionForTenant,
} from '../../../test/support/person-data-key-fakes.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const PERSON_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSON_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function setup() {
  const store = new InMemoryPersonDataKeyStore();
  const info = vi.fn();
  const keyPort = new DevelopmentKeyPort(new Uint8Array(32).fill(5));
  const keys = new PersonDataKeys(keyPort, store, { info, debug: vi.fn() });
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
  it('creates a key lazily on first use and returns the same key afterwards', async () => {
    const { keys, store, tx } = setup();
    expect(store.rows.size).toBe(0);

    const first = await keys.forSubject(tx, PERSON_A);
    const second = await keys.forSubject(tx, PERSON_A);

    expect(store.rows.size).toBe(1);
    expect(first.keyId).toBe(second.keyId);
    expect(first.material).toHaveLength(32);
    expect(second.material).toEqual(first.material);
  });

  it('gives each person their own key', async () => {
    const { keys, tx } = setup();

    const a = await keys.forSubject(tx, PERSON_A);
    const b = await keys.forSubject(tx, PERSON_B);

    expect(a.keyId).not.toBe(b.keyId);
    expect(a.material).not.toEqual(b.material);
  });

  it('stores the key wrapped, never in the clear', async () => {
    const { keys, store, tx } = setup();

    const key = await keys.forSubject(tx, PERSON_A);
    const stored = store.rows.get(PERSON_A)?.wrapped;

    expect(stored?.wrappingKeyId).toMatch(/^dev:/);
    expect(Buffer.from(stored?.bytes ?? []).includes(Buffer.from(key.material))).toBe(false);
  });

  it('finds the key an envelope names by its id', async () => {
    const { keys, tx } = setup();
    const created = await keys.forSubject(tx, PERSON_A);

    const found = await keys.byKeyId(tx, created.keyId);

    expect(found.material).toEqual(created.material);
  });

  it('reports an unknown or malformed key id as not found', async () => {
    const { keys, tx } = setup();

    expect(await reasonOf(keys.byKeyId(tx, '99999999-9999-4999-8999-999999999999'))).toBe(
      CRYPTO_ERROR_REASONS.dataKeyNotFound,
    );
    expect(await reasonOf(keys.byKeyId(tx, "x'; drop table person_data_key; --"))).toBe(
      CRYPTO_ERROR_REASONS.dataKeyNotFound,
    );
  });

  it('refuses a subject that is not a UUID', async () => {
    const { keys, tx } = setup();

    expect(await reasonOf(keys.forSubject(tx, 'not-a-uuid'))).toBe(
      CRYPTO_ERROR_REASONS.invalidSubject,
    );
    expect(await reasonOf(keys.destroy(tx, 'not-a-uuid'))).toBe(
      CRYPTO_ERROR_REASONS.invalidSubject,
    );
  });

  it('refuses a transaction that is not bound to a tenant', async () => {
    const { keys, store } = setup();

    expect(await reasonOf(keys.forSubject(transactionForTenant(null), PERSON_A))).toBe(
      CRYPTO_ERROR_REASONS.tenantNotBound,
    );
    expect(store.rows.size).toBe(0);
  });

  it('survives two first uses racing: both get the winner key and one row exists', async () => {
    const { keys, store, tx } = setup();

    const [one, two] = await Promise.all([
      keys.forSubject(tx, PERSON_A),
      keys.forSubject(tx, PERSON_A),
    ]);

    expect(store.rows.size).toBe(1);
    expect(one.material).toEqual(two.material);
  });

  it('refuses a wrapped key that was copied onto another person', async () => {
    const { keys, store, tx } = setup();
    await keys.forSubject(tx, PERSON_A);
    await keys.forSubject(tx, PERSON_B);
    const a = store.rows.get(PERSON_A);
    const b = store.rows.get(PERSON_B);
    if (a === undefined || b === undefined) {
      throw new Error('rows missing');
    }
    store.rows.set(PERSON_B, { ...b, wrapped: a.wrapped });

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

  describe('crypto-shredding', () => {
    it('destroys the wrapped key, keeps a tombstone and says so', async () => {
      const { keys, store, tx } = setup();
      await keys.forSubject(tx, PERSON_A);

      expect(await keys.destroy(tx, PERSON_A)).toBe('destroyed');

      const row = store.rows.get(PERSON_A);
      expect(row?.wrapped).toBeNull();
      expect(row?.destroyedAt).not.toBeNull();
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

      expect(store.rows.get(PERSON_B)?.destroyedAt).not.toBeNull();
      expect(await reasonOf(keys.forSubject(tx, PERSON_B))).toBe(
        CRYPTO_ERROR_REASONS.dataKeyDestroyed,
      );
      expect(await keys.destroy(tx, PERSON_B)).toBe('already_destroyed');
    });

    it('makes the key unreadable by id and by subject, and never mints a new key for an erased person', async () => {
      const { keys, store, tx } = setup();
      const created = await keys.forSubject(tx, PERSON_A);
      await keys.destroy(tx, PERSON_A);

      expect(await reasonOf(keys.byKeyId(tx, created.keyId))).toBe(
        CRYPTO_ERROR_REASONS.dataKeyDestroyed,
      );
      expect(await reasonOf(keys.forSubject(tx, PERSON_A))).toBe(
        CRYPTO_ERROR_REASONS.dataKeyDestroyed,
      );
      expect(store.rows.size).toBe(1);
    });

    it('leaves other people untouched', async () => {
      const { keys, tx } = setup();
      await keys.forSubject(tx, PERSON_A);
      const before = await keys.forSubject(tx, PERSON_B);

      await keys.destroy(tx, PERSON_A);

      expect((await keys.forSubject(tx, PERSON_B)).material).toEqual(before.material);
    });
  });

  it('logs the key id and subject id on create and destroy, and never key material', async () => {
    const { keys, info, tx } = setup();

    const key = await keys.forSubject(tx, PERSON_A);
    await keys.destroy(tx, PERSON_A);
    await keys.destroy(tx, PERSON_A);

    const logged = JSON.stringify(info.mock.calls);
    expect(logged).toContain(key.keyId);
    expect(logged).not.toContain(Buffer.from(key.material).toString('hex'));
    expect(logged).not.toContain(Buffer.from(key.material).toString('base64'));
    expect(info).toHaveBeenCalledTimes(2);
  });
});
