import { describe, expect, it } from 'vitest';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { DEVELOPMENT_ROOT_KEY_BYTES, DevelopmentKeyPort } from './development-key-port.js';
import { ed25519Verify } from './ed25519.js';

const rootKey = (fill: number): Uint8Array => new Uint8Array(DEVELOPMENT_ROOT_KEY_BYTES).fill(fill);
const DATA_KEY = new Uint8Array(32).map((_, index) => index);
const CONTEXT = 'pm.person-data-key.v1:tenant:t1:subject:s1';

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

describe('DevelopmentKeyPort signing', () => {
  const port = new DevelopmentKeyPort(rootKey(1));

  it('signs so that the published public key verifies', async () => {
    const message = new TextEncoder().encode('pm.signature.v1');

    const signature = await port.sign('seal.t1.1', message);
    const publicKey = await port.publicKey('seal.t1.1');

    expect(signature).toHaveLength(64);
    expect(publicKey).toHaveLength(32);
    expect(ed25519Verify(publicKey, message, signature)).toBe(true);
  });

  it('is stable: the same root and key ref always give the same key', async () => {
    const again = new DevelopmentKeyPort(rootKey(1));

    expect(await again.publicKey('seal.t1.1')).toEqual(await port.publicKey('seal.t1.1'));
  });

  it('gives each key ref its own key, and each root its own keys', async () => {
    const a = Buffer.from(await port.publicKey('seal.t1.1')).toString('hex');
    const b = Buffer.from(await port.publicKey('seal.t1.2')).toString('hex');
    const c = Buffer.from(await new DevelopmentKeyPort(rootKey(2)).publicKey('seal.t1.1')).toString(
      'hex',
    );

    expect(new Set([a, b, c]).size).toBe(3);
  });

  it('a signature does not verify under another key ref', async () => {
    const message = new Uint8Array([1, 2, 3]);
    const signature = await port.sign('seal.t1.1', message);

    expect(ed25519Verify(await port.publicKey('seal.t1.2'), message, signature)).toBe(false);
  });

  it.each(['', 'Upper', 'has space', '-leading', 'a'.repeat(129)])(
    'refuses the key ref %j',
    async (keyRef) => {
      expect(await reasonOf(port.sign(keyRef, new Uint8Array(0)))).toBe(
        CRYPTO_ERROR_REASONS.invalidKeyRef,
      );
      expect(await reasonOf(port.publicKey(keyRef))).toBe(CRYPTO_ERROR_REASONS.invalidKeyRef);
    },
  );

  it('refuses a root key that is not 32 bytes', () => {
    expect(() => new DevelopmentKeyPort(new Uint8Array(16))).toThrow(CryptoError);
  });
});

describe('DevelopmentKeyPort data-key wrapping', () => {
  const port = new DevelopmentKeyPort(rootKey(1));

  it('wraps and unwraps a data key', async () => {
    const wrapped = await port.wrapDataKey(DATA_KEY, CONTEXT);

    expect(await port.unwrapDataKey(wrapped, CONTEXT)).toEqual(DATA_KEY);
  });

  it('does not store the key in the clear and wraps the same key differently each time', async () => {
    const first = await port.wrapDataKey(DATA_KEY, CONTEXT);
    const second = await port.wrapDataKey(DATA_KEY, CONTEXT);

    expect(Buffer.from(first.bytes).includes(Buffer.from(DATA_KEY))).toBe(false);
    expect(first.bytes).not.toEqual(second.bytes);
  });

  it('names the wrapping key by a fingerprint that is safe to log and does not reveal the root', () => {
    expect(port.wrappingKeyId).toMatch(/^dev:[0-9a-f]{16}$/);
    expect(port.wrappingKeyId).not.toBe(new DevelopmentKeyPort(rootKey(2)).wrappingKeyId);
  });

  it('refuses another owner context', async () => {
    const wrapped = await port.wrapDataKey(DATA_KEY, CONTEXT);

    expect(await reasonOf(port.unwrapDataKey(wrapped, `${CONTEXT}x`))).toBe(
      CRYPTO_ERROR_REASONS.unwrapFailed,
    );
  });

  it('refuses every flipped byte of the wrapped key', async () => {
    const wrapped = await port.wrapDataKey(DATA_KEY, CONTEXT);

    for (let offset = 0; offset < wrapped.bytes.length; offset += 1) {
      const bytes = wrapped.bytes.slice();
      bytes[offset] = (bytes[offset] ?? 0) ^ 0x01;
      expect(
        await reasonOf(port.unwrapDataKey({ ...wrapped, bytes }, CONTEXT)),
        `offset ${String(offset)}`,
      ).toBe(CRYPTO_ERROR_REASONS.unwrapFailed);
    }
  });

  it('refuses a wrapped key of the wrong length', async () => {
    const wrapped = await port.wrapDataKey(DATA_KEY, CONTEXT);

    expect(
      await reasonOf(port.unwrapDataKey({ ...wrapped, bytes: wrapped.bytes.slice(1) }, CONTEXT)),
    ).toBe(CRYPTO_ERROR_REASONS.unwrapFailed);
  });

  it('says a key wrapped under another root is unknown (the wrong key), not tampered', async () => {
    const wrapped = await new DevelopmentKeyPort(rootKey(2)).wrapDataKey(DATA_KEY, CONTEXT);

    expect(await reasonOf(port.unwrapDataKey(wrapped, CONTEXT))).toBe(
      CRYPTO_ERROR_REASONS.unknownWrappingKey,
    );
  });

  it('refuses to wrap a key that is not 32 bytes', async () => {
    expect(await reasonOf(port.wrapDataKey(new Uint8Array(16), CONTEXT))).toBe(
      CRYPTO_ERROR_REASONS.invalidDataKey,
    );
  });
});

describe('DevelopmentKeyPort master-key rotation (key ring)', () => {
  const retired = new DevelopmentKeyPort(rootKey(1));

  it('wraps under the current root and unwraps a key wrapped under a retired one', async () => {
    const wrappedOld = await retired.wrapDataKey(DATA_KEY, CONTEXT);
    const rotated = new DevelopmentKeyPort(rootKey(2), [rootKey(1)]);

    expect(await rotated.unwrapDataKey(wrappedOld, CONTEXT)).toEqual(DATA_KEY);
    expect((await rotated.wrapDataKey(DATA_KEY, CONTEXT)).wrappingKeyId).toBe(
      rotated.wrappingKeyId,
    );
    expect(rotated.wrappingKeyId).not.toBe(retired.wrappingKeyId);
  });

  it('rewraps a retired-root key under the current root, keeping the same data key and owner', async () => {
    const wrappedOld = await retired.wrapDataKey(DATA_KEY, CONTEXT);
    const rotated = new DevelopmentKeyPort(rootKey(2), [rootKey(1)]);

    const rewrapped = await rotated.rewrapDataKey(wrappedOld, CONTEXT);

    expect(rewrapped.wrappingKeyId).toBe(rotated.wrappingKeyId);
    expect(await rotated.unwrapDataKey(rewrapped, CONTEXT)).toEqual(DATA_KEY);
    expect(await reasonOf(rotated.unwrapDataKey(rewrapped, `${CONTEXT}x`))).toBe(
      CRYPTO_ERROR_REASONS.unwrapFailed,
    );
    // Once re-wrapped, the retired root is no longer needed.
    expect(await new DevelopmentKeyPort(rootKey(2)).unwrapDataKey(rewrapped, CONTEXT)).toEqual(
      DATA_KEY,
    );
  });

  it('returns a key already under the current root unchanged, but still authenticates it', async () => {
    const current = new DevelopmentKeyPort(rootKey(2), [rootKey(1)]);
    const wrapped = await current.wrapDataKey(DATA_KEY, CONTEXT);

    expect(await current.rewrapDataKey(wrapped, CONTEXT)).toBe(wrapped);
    expect(await reasonOf(current.rewrapDataKey(wrapped, `${CONTEXT}x`))).toBe(
      CRYPTO_ERROR_REASONS.unwrapFailed,
    );
  });

  it('fails with UNKNOWN_WRAPPING_KEY once the retired root is dropped before a rewrap', async () => {
    const wrappedOld = await retired.wrapDataKey(DATA_KEY, CONTEXT);

    expect(
      await reasonOf(new DevelopmentKeyPort(rootKey(2)).rewrapDataKey(wrappedOld, CONTEXT)),
    ).toBe(CRYPTO_ERROR_REASONS.unknownWrappingKey);
  });

  it('refuses a retired root that is not 32 bytes', () => {
    expect(() => new DevelopmentKeyPort(rootKey(2), [new Uint8Array(8)])).toThrow(CryptoError);
  });
});
