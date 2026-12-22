import { describe, expect, it } from 'vitest';
import type { CryptoConfig } from '../../config/crypto-config.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import { DevelopmentKeyPort } from './development-key-port.js';
import { createKeyPort, type KeyPortSettings, UnconfiguredKeyPort } from './key-port.factory.js';

const development: CryptoConfig = {
  provider: 'development',
  developmentRootKey: new Uint8Array(32).fill(4),
  developmentRetiredRootKeys: [],
  escrowKeyFile: null,
};
const none: CryptoConfig = {
  provider: null,
  developmentRootKey: null,
  developmentRetiredRootKeys: [],
  escrowKeyFile: null,
};

const settings = (
  deploymentProfile: KeyPortSettings['deploymentProfile'],
  crypto: CryptoConfig,
): KeyPortSettings => ({ deploymentProfile, crypto });

function reasonOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof CryptoError) {
      return error.reason;
    }
    throw error;
  }
  return 'no error';
}

describe('createKeyPort', () => {
  it('refuses the development adapter in the production profile', () => {
    expect(reasonOf(() => createKeyPort(settings('production', development)))).toBe(
      CRYPTO_ERROR_REASONS.providerRefusedInProduction,
    );
  });

  it.each(['local', 'demo'] as const)(
    'builds the development adapter in the %s profile',
    (profile) => {
      expect(createKeyPort(settings(profile, development))).toBeInstanceOf(DevelopmentKeyPort);
    },
  );

  it('refuses a development provider without a root key', () => {
    expect(
      reasonOf(() =>
        createKeyPort(
          settings('local', {
            provider: 'development',
            developmentRootKey: null,
            developmentRetiredRootKeys: [],
            escrowKeyFile: null,
          }),
        ),
      ),
    ).toBe(CRYPTO_ERROR_REASONS.providerNotConfigured);
  });

  it.each(['local', 'demo', 'production'] as const)(
    'with no provider, %s gets a port that fails every call with PROVIDER_NOT_CONFIGURED (503), never a default key',
    async (profile) => {
      const port = createKeyPort(settings(profile, none));
      expect(port).toBeInstanceOf(UnconfiguredKeyPort);

      for (const call of [
        () => port.sign('seal.t.1', new Uint8Array(0)),
        () => port.publicKey('seal.t.1'),
        () => port.wrapDataKey(new Uint8Array(32), 'ctx'),
        () => port.unwrapDataKey({ wrappingKeyId: 'x', bytes: new Uint8Array(60) }, 'ctx'),
        () => port.rewrapDataKey({ wrappingKeyId: 'x', bytes: new Uint8Array(60) }, 'ctx'),
      ]) {
        await expect(call()).rejects.toMatchObject({
          reason: CRYPTO_ERROR_REASONS.providerNotConfigured,
          status: 503,
        });
      }
    },
  );

  it('passes the retired roots to the adapter, so keys wrapped before a rotation still unwrap', async () => {
    const before = createKeyPort(settings('local', development));
    const wrapped = await before.wrapDataKey(new Uint8Array(32).fill(1), 'ctx');
    const after = createKeyPort(
      settings('local', {
        provider: 'development',
        developmentRootKey: new Uint8Array(32).fill(9),
        developmentRetiredRootKeys: [new Uint8Array(32).fill(4)],
        escrowKeyFile: null,
      }),
    );

    expect(await after.unwrapDataKey(wrapped, 'ctx')).toEqual(new Uint8Array(32).fill(1));
  });
});
