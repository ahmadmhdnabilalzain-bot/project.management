import { describe, expect, it, vi } from 'vitest';
import { ColumnEncryption } from './column-encryption.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { DevelopmentKeyPort } from './development-key-port.js';
import type { FieldBinding } from './field-envelope.js';
import { PersonDataKeys } from './person-data-keys.js';
import {
  InMemoryPersonDataKeyStore,
  transactionForTenant,
} from '../../../test/support/person-data-key-fakes.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const PERSON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BINDING: FieldBinding = {
  table: 'person_document',
  column: 'number_enc',
  rowId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
};
/** A recognisable fake passport number: the canary the logs and the stored bytes must never contain. */
const SECRET = 'PASSPORT-CANARY-7731905';

function setup() {
  const store = new InMemoryPersonDataKeyStore();
  const calls: unknown[] = [];
  const record = (...args: unknown[]) => calls.push(args);
  const keys = new PersonDataKeys(new DevelopmentKeyPort(new Uint8Array(32).fill(5)), store, {
    info: record,
    debug: record,
  });
  const encryption = new ColumnEncryption(keys, { debug: record, error: record });
  return { encryption, keys, store, calls, tx: transactionForTenant(TENANT) };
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

describe('ColumnEncryption', () => {
  it('round-trips text through the stored envelope', async () => {
    const { encryption, tx } = setup();

    const stored = await encryption.encryptText(tx, {
      subjectId: PERSON,
      text: SECRET,
      binding: BINDING,
    });

    expect(await encryption.decryptText(tx, { envelope: stored, binding: BINDING })).toBe(SECRET);
  });

  it('round-trips raw bytes', async () => {
    const { encryption, tx } = setup();
    const bytes = new Uint8Array([0, 1, 2, 255]);

    const stored = await encryption.encrypt(tx, {
      subjectId: PERSON,
      plaintext: bytes,
      binding: BINDING,
    });

    expect(await encryption.decrypt(tx, { envelope: stored, binding: BINDING })).toEqual(bytes);
  });

  it('keeps the plaintext out of the stored bytes', async () => {
    const { encryption, tx } = setup();

    const stored = await encryption.encryptText(tx, {
      subjectId: PERSON,
      text: SECRET,
      binding: BINDING,
    });

    expect(Buffer.from(stored).includes(Buffer.from(SECRET))).toBe(false);
  });

  it('refuses a ciphertext read from another row, column or table', async () => {
    const { encryption, tx } = setup();
    const stored = await encryption.encryptText(tx, {
      subjectId: PERSON,
      text: SECRET,
      binding: BINDING,
    });

    for (const moved of [
      { ...BINDING, rowId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' },
      { ...BINDING, column: 'other_enc' },
      { ...BINDING, table: 'company_document' },
    ]) {
      expect(await reasonOf(encryption.decrypt(tx, { envelope: stored, binding: moved }))).toBe(
        CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
      );
    }
  });

  it('refuses a tampered envelope', async () => {
    const { encryption, tx } = setup();
    const stored = await encryption.encryptText(tx, {
      subjectId: PERSON,
      text: SECRET,
      binding: BINDING,
    });
    const tampered = stored.slice();
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;

    expect(await reasonOf(encryption.decrypt(tx, { envelope: tampered, binding: BINDING }))).toBe(
      CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
    );
  });

  it('refuses an envelope that names a data key this tenant does not have', async () => {
    const { encryption, tx } = setup();
    const stored = await encryption.encryptText(tx, {
      subjectId: PERSON,
      text: SECRET,
      binding: BINDING,
    });
    const other = setup();

    expect(
      await reasonOf(other.encryption.decrypt(other.tx, { envelope: stored, binding: BINDING })),
    ).toBe(CRYPTO_ERROR_REASONS.dataKeyNotFound);
  });

  it('cannot read the data after the person key is destroyed (crypto-shredding)', async () => {
    const { encryption, keys, tx } = setup();
    const stored = await encryption.encryptText(tx, {
      subjectId: PERSON,
      text: SECRET,
      binding: BINDING,
    });
    expect(await encryption.decryptText(tx, { envelope: stored, binding: BINDING })).toBe(SECRET);

    await keys.destroy(tx, PERSON);

    expect(await reasonOf(encryption.decrypt(tx, { envelope: stored, binding: BINDING }))).toBe(
      CRYPTO_ERROR_REASONS.dataKeyDestroyed,
    );
    expect(
      await reasonOf(
        encryption.encryptText(tx, { subjectId: PERSON, text: SECRET, binding: BINDING }),
      ),
    ).toBe(CRYPTO_ERROR_REASONS.dataKeyDestroyed);
  });

  it('wipes the data key it used', async () => {
    const { encryption, keys, tx } = setup();
    const spy = vi.spyOn(keys, 'forSubject');

    await encryption.encryptText(tx, { subjectId: PERSON, text: SECRET, binding: BINDING });

    const used = (await spy.mock.results[0]?.value) as { material: Uint8Array };
    expect(used.material).toHaveLength(32);
    expect(used.material.every((byte) => byte === 0)).toBe(true);
  });

  it('never lets a plaintext, a key or an envelope reach a log call, on success or failure', async () => {
    const { encryption, keys, calls, tx } = setup();
    const stored = await encryption.encryptText(tx, {
      subjectId: PERSON,
      text: SECRET,
      binding: BINDING,
    });
    await encryption.decryptText(tx, { envelope: stored, binding: BINDING });
    await reasonOf(
      encryption.decrypt(tx, { envelope: stored, binding: { ...BINDING, column: 'x_enc' } }),
    );
    const key = await keys.forSubject(tx, PERSON);
    await keys.destroy(tx, PERSON);

    const logged = JSON.stringify(calls);
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain(Buffer.from(key.material).toString('hex'));
    expect(logged).not.toContain(Buffer.from(key.material).toString('base64'));
    expect(logged).not.toContain(Buffer.from(stored).toString('hex'));
    expect(logged).not.toContain(Buffer.from(stored).toString('base64'));
    expect(logged).toContain(key.keyId);
    expect(calls.length).toBeGreaterThan(0);
  });
});
