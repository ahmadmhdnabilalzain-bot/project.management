import { describe, expect, it, vi } from 'vitest';
import { CryptoError, CRYPTO_ERROR_REASONS } from './crypto.errors.js';
import { KeyProof, type KeyProofState } from './key-proof.js';

const logger = () => ({ warn: vi.fn(), error: vi.fn() });
const proven: KeyProofState = { state: 'proven', wrappingKeys: 1, lost: 0 };

describe('KeyProof', () => {
  it('runs the proof again after a store that could not be asked, then not again', async () => {
    const run = vi
      .fn<() => Promise<KeyProofState>>()
      .mockResolvedValueOnce({
        state: 'store-unavailable',
        reason: CRYPTO_ERROR_REASONS.keyStoreSealed,
      })
      .mockResolvedValue(proven);
    const proof = new KeyProof(true, run, logger());

    await proof.ensureAtStartup();
    await proof.ensure();
    await proof.ensure();

    expect(run).toHaveBeenCalledTimes(2);
  });

  it('stays unproven, and asks for new tokens, while the store refuses the token', async () => {
    const log = logger();
    const run = vi.fn<() => Promise<KeyProofState>>().mockResolvedValue({
      state: 'store-unavailable',
      reason: CRYPTO_ERROR_REASONS.keyStoreDenied,
    });
    const proof = new KeyProof(true, run, log);

    await expect(proof.ensureAtStartup()).resolves.toBeUndefined();
    await expect(proof.ensure()).rejects.toMatchObject({ reason: 'KEY_STORE_DENIED' });

    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: 'KEY_STORE_DENIED',
        message: expect.stringContaining('issue new tokens') as unknown,
      }),
    );
  });

  it('keeps failing a wrong store met after start-up', async () => {
    const wrong = new CryptoError(CRYPTO_ERROR_REASONS.unwrapFailed, 'no');
    const run = vi.fn<() => Promise<KeyProofState>>().mockRejectedValue(wrong);
    const proof = new KeyProof(true, run, logger());

    await expect(proof.ensure()).rejects.toBe(wrong);
    await expect(proof.ensure()).rejects.toBe(wrong);
  });

  it('runs one proof for checks that arrive together', async () => {
    const run = vi.fn<() => Promise<KeyProofState>>().mockResolvedValue(proven);
    const proof = new KeyProof(true, run, logger());

    await Promise.all([proof.ensure(), proof.ensure()]);

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('asks nothing where no installation data is at stake', async () => {
    const run = vi.fn<() => Promise<KeyProofState>>();
    const proof = new KeyProof(false, run, logger());

    await proof.ensureAtStartup();
    await proof.ensure();

    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a new key until it has proven the store, without waiting for the proof', async () => {
    let finish: (state: KeyProofState) => void = () => undefined;
    const run = vi.fn<() => Promise<KeyProofState>>().mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const proof = new KeyProof(true, run, logger());
    const refused = () => {
      proof.assertProven();
    };

    expect(refused).toThrow('not yet proven');
    expect(refused).toThrow('not yet proven');
    expect(run).toHaveBeenCalledTimes(1);

    finish(proven);
    await proof.ensure();
    expect(refused).not.toThrow();
  });
});
