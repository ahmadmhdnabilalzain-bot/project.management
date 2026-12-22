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

    expect(
      await encryption.decryptText(tx, { subjectId: PERSON, envelope: stored, binding: BINDING }),
    ).toBe(SECRET);
  });

  it('round-trips raw bytes', async () => {
    const { encryption, tx } = setup();
    const bytes = new Uint8Array([0, 1, 2, 255]);

    const stored = await encryption.encrypt(tx, {
      subjectId: PERSON,
      plaintext: bytes,
      binding: BINDING,
    });

    expect(
      await encryption.decrypt(tx, { subjectId: PERSON, envelope: stored, binding: BINDING }),
    ).toEqual(bytes);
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
      expect(
        await reasonOf(
          encryption.decrypt(tx, { subjectId: PERSON, envelope: stored, binding: moved }),
        ),
      ).toBe(CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed);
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

    expect(
      await reasonOf(
        encryption.decrypt(tx, { subjectId: PERSON, envelope: tampered, binding: BINDING }),
      ),
    ).toBe(CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed);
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
      await reasonOf(
        other.encryption.decrypt(other.tx, {
          subjectId: PERSON,
          envelope: stored,
          binding: BINDING,
        }),
      ),
    ).toBe(CRYPTO_ERROR_REASONS.dataKeyNotFound);
  });

  it("refuses a value sealed under another person's key, so it cannot survive their erasure", async () => {
    const { encryption, tx } = setup();
    const stored = await encryption.encryptText(tx, {
      subjectId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      text: SECRET,
      binding: BINDING,
    });

    expect(
      await reasonOf(
        encryption.decrypt(tx, { subjectId: PERSON, envelope: stored, binding: BINDING }),
      ),
    ).toBe(CRYPTO_ERROR_REASONS.dataKeySubjectMismatch);
  });

  it('cannot read the data after the person key is destroyed (crypto-shredding)', async () => {
    const { encryption, keys, tx } = setup();
    const stored = await encryption.encryptText(tx, {
      subjectId: PERSON,
      text: SECRET,
      binding: BINDING,
    });
    expect(
      await encryption.decryptText(tx, { subjectId: PERSON, envelope: stored, binding: BINDING }),
    ).toBe(SECRET);

    await keys.destroy(tx, PERSON);

    expect(
      await reasonOf(
        encryption.decrypt(tx, { subjectId: PERSON, envelope: stored, binding: BINDING }),
      ),
    ).toBe(CRYPTO_ERROR_REASONS.dataKeyDestroyed);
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

    const used = (await spy.mock.results[0]?.value) as { keyMaterial: Uint8Array };
    expect(used.keyMaterial).toHaveLength(32);
    expect(used.keyMaterial.every((byte) => byte === 0)).toBe(true);
  });

  it('never lets a plaintext, a key or an envelope reach a log call, on success or failure', async () => {
    const { encryption, keys, calls, tx } = setup();
    const stored = await encryption.encryptText(tx, {
      subjectId: PERSON,
      text: SECRET,
      binding: BINDING,
    });
    await encryption.decryptText(tx, { subjectId: PERSON, envelope: stored, binding: BINDING });
    await reasonOf(
      encryption.decrypt(tx, {
        subjectId: PERSON,
        envelope: stored,
        binding: { ...BINDING, column: 'x_enc' },
      }),
    );
    const key = await keys.forSubject(tx, PERSON);
    await keys.destroy(tx, PERSON);

    const logged = JSON.stringify(calls);
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain(Buffer.from(key.keyMaterial).toString('hex'));
    expect(logged).not.toContain(Buffer.from(key.keyMaterial).toString('base64'));
    expect(logged).not.toContain(Buffer.from(stored).toString('hex'));
    expect(logged).not.toContain(Buffer.from(stored).toString('base64'));
    expect(logged).toContain(key.keyId);
    expect(calls.length).toBeGreaterThan(0);
  });

  describe('error logging (identifiers only)', () => {
    function withErrorSpy() {
      const store = new InMemoryPersonDataKeyStore();
      const error = vi.fn();
      const quiet = { info: vi.fn(), debug: vi.fn() };
      const keys = new PersonDataKeys(
        new DevelopmentKeyPort(new Uint8Array(32).fill(5)),
        store,
        quiet,
      );
      return {
        encryption: new ColumnEncryption(keys, { debug: vi.fn(), error }),
        keys,
        error,
        tx: transactionForTenant(TENANT),
      };
    }
    const lastLogged = (error: ReturnType<typeof vi.fn>): Record<string, unknown> =>
      (error.mock.calls.at(-1)?.[0] ?? {}) as Record<string, unknown>;

    it('logs a malformed envelope at error with the binding and the reason, never the bytes', async () => {
      const { encryption, error, tx } = withErrorSpy();
      const junk = new Uint8Array([1, 200, 7, 7, 7]);

      expect(
        await reasonOf(
          encryption.decrypt(tx, { subjectId: PERSON, envelope: junk, binding: BINDING }),
        ),
      ).toBe(CRYPTO_ERROR_REASONS.envelopeMalformed);

      expect(lastLogged(error)).toMatchObject({
        operation: 'decrypt',
        ...BINDING,
        reason: CRYPTO_ERROR_REASONS.envelopeMalformed,
      });
      expect(JSON.stringify(error.mock.calls)).not.toContain(Buffer.from(junk).toString('hex'));
    });

    it('logs an unsupported version at error', async () => {
      const { encryption, error, tx } = withErrorSpy();
      const stored = await encryption.encryptText(tx, {
        subjectId: PERSON,
        text: SECRET,
        binding: BINDING,
      });
      const future = stored.slice();
      future[0] = 2;

      await reasonOf(
        encryption.decrypt(tx, { subjectId: PERSON, envelope: future, binding: BINDING }),
      );

      expect(lastLogged(error)).toMatchObject({
        reason: CRYPTO_ERROR_REASONS.envelopeUnsupportedVersion,
      });
    });

    it('logs DATA_KEY_NOT_FOUND with the key id the envelope named', async () => {
      const writer = withErrorSpy();
      const stored = await writer.encryption.encryptText(writer.tx, {
        subjectId: PERSON,
        text: SECRET,
        binding: BINDING,
      });
      const reader = withErrorSpy();

      await reasonOf(
        reader.encryption.decrypt(reader.tx, {
          subjectId: PERSON,
          envelope: stored,
          binding: BINDING,
        }),
      );

      expect(lastLogged(reader.error)).toMatchObject({
        reason: CRYPTO_ERROR_REASONS.dataKeyNotFound,
      });
      expect(String(lastLogged(reader.error)['keyId'])).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('logs DATA_KEY_DESTROYED on a read after erasure, and on a write for an erased person', async () => {
      const { encryption, keys, error, tx } = withErrorSpy();
      const stored = await encryption.encryptText(tx, {
        subjectId: PERSON,
        text: SECRET,
        binding: BINDING,
      });
      await keys.destroy(tx, PERSON);

      await reasonOf(
        encryption.decrypt(tx, { subjectId: PERSON, envelope: stored, binding: BINDING }),
      );
      expect(lastLogged(error)).toMatchObject({
        operation: 'decrypt',
        reason: CRYPTO_ERROR_REASONS.dataKeyDestroyed,
      });

      await reasonOf(
        encryption.encryptText(tx, { subjectId: PERSON, text: SECRET, binding: BINDING }),
      );
      expect(lastLogged(error)).toMatchObject({
        operation: 'encrypt',
        reason: CRYPTO_ERROR_REASONS.dataKeyDestroyed,
      });
      expect(JSON.stringify(error.mock.calls)).not.toContain(SECRET);
    });

    it('does not log a garbled key id from a tampered envelope', async () => {
      const { encryption, error, tx } = withErrorSpy();
      const stored = await encryption.encryptText(tx, {
        subjectId: PERSON,
        text: SECRET,
        binding: BINDING,
      });
      const tampered = stored.slice();
      tampered[2] = 0x7b; // a brace in the key id: log-injection shaped

      await reasonOf(
        encryption.decrypt(tx, { subjectId: PERSON, envelope: tampered, binding: BINDING }),
      );

      expect(lastLogged(error)).not.toHaveProperty('keyId');
    });
  });

  describe('after a data-key rotation', () => {
    it('reads values sealed under the old version, seals new ones under the new version', async () => {
      const { encryption, keys, tx } = setup();
      const old = await encryption.encryptText(tx, {
        subjectId: PERSON,
        text: 'before',
        binding: BINDING,
      });

      const { keyId } = await keys.rotate(tx, PERSON);
      const fresh = await encryption.encryptText(tx, {
        subjectId: PERSON,
        text: 'after',
        binding: { ...BINDING, rowId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' },
      });

      expect(
        await encryption.decryptText(tx, { subjectId: PERSON, envelope: old, binding: BINDING }),
      ).toBe('before');
      expect(
        await encryption.decryptText(tx, {
          subjectId: PERSON,
          envelope: fresh,
          binding: { ...BINDING, rowId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' },
        }),
      ).toBe('after');
      expect(new TextDecoder().decode(fresh.subarray(2, 38))).toBe(keyId);
      expect(new TextDecoder().decode(old.subarray(2, 38))).not.toBe(keyId);
    });

    it('erasure makes values from every version unreadable', async () => {
      const { encryption, keys, tx } = setup();
      const old = await encryption.encryptText(tx, {
        subjectId: PERSON,
        text: 'before',
        binding: BINDING,
      });
      await keys.rotate(tx, PERSON);

      await keys.destroy(tx, PERSON);

      expect(
        await reasonOf(
          encryption.decrypt(tx, { subjectId: PERSON, envelope: old, binding: BINDING }),
        ),
      ).toBe(CRYPTO_ERROR_REASONS.dataKeyDestroyed);
    });
  });
});
