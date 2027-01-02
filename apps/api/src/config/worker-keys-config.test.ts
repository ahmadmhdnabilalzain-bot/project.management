import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkWorkerKeys, toWorkerKeys, workerKeysEnvShape } from './worker-keys-config.js';

const ROOT_KEY = Buffer.alloc(32, 7).toString('base64');
const TRANSIT = {
  CRYPTO_KEY_PROVIDER: 'transit',
  KEY_STORE_URL: 'https://keys.internal:8200',
  DATA_KEY_STORE_TOKEN_FILE: '/var/run/key-store/data/token',
};

const parse = (env: Record<string, string>, profile: 'demo' | 'production') =>
  z
    .object(workerKeysEnvShape)
    .superRefine((value, context) => {
      checkWorkerKeys(value, profile, context);
    })
    .safeParse(env);

const refused = (env: Record<string, string>, profile: 'demo' | 'production') =>
  parse(env, profile).error?.issues.map((issue) => issue.path.join('.'));

describe('the keys of the worker', () => {
  it('are left out without a provider, and nothing is asked for', () => {
    const result = parse({}, 'production');

    expect(result.success && toWorkerKeys(result.data)).toBeNull();
  });

  it('take the development provider outside production', () => {
    const result = parse(
      { CRYPTO_KEY_PROVIDER: 'development', CRYPTO_DEV_ROOT_KEY: ROOT_KEY },
      'demo',
    );

    expect(result.success && toWorkerKeys(result.data)?.crypto.provider).toBe('development');
  });

  it('take the key store in production, with neither an escrow key nor a session key', () => {
    const result = parse(TRANSIT, 'production');

    expect(result.success && toWorkerKeys(result.data)?.keyStore).toMatchObject({
      dataTokenFile: TRANSIT.DATA_KEY_STORE_TOKEN_FILE,
      sessionTokenFile: null,
    });
  });

  it('refuse the development provider in production', () => {
    expect(
      refused({ CRYPTO_KEY_PROVIDER: 'development', CRYPTO_DEV_ROOT_KEY: ROOT_KEY }, 'production'),
    ).toContain('CRYPTO_KEY_PROVIDER');
  });

  it('refuse half a setting', () => {
    expect(refused({ CRYPTO_KEY_PROVIDER: 'development' }, 'demo')).toContain(
      'CRYPTO_DEV_ROOT_KEY',
    );
    expect(refused({ CRYPTO_KEY_PROVIDER: 'transit' }, 'production')).toContain(
      'DATA_KEY_STORE_TOKEN_FILE',
    );
  });
});
