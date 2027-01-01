import { describe, expect, it } from 'vitest';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { authTestEnvironment } from './auth-test-environment.js';
import { ConfigValidationError, loadConfig } from './load-config.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const TOKEN_FILES = {
  SESSION_KEY_STORE_TOKEN_FILE: '/run/secrets/session-key-token',
  DATA_KEY_STORE_TOKEN_FILE: '/run/secrets/data-key-token',
};
/** A complete production configuration: the set a client installation needs. */
const production = {
  ...authTestEnvironment,
  ...TOKEN_FILES,
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  ...TEST_SCANNER,
  ...TEST_INSTALLATION,
  TELEMETRY_MODE: 'off',
  DATABASE_URL: 'postgres://pm_app:a-real-password@db.internal:5432/pm?sslmode=verify-full',
  S3_REGION: 'me-central-1',
  S3_BUCKET: 'pm',
  S3_ACCESS_KEY_ID: 'app',
  S3_SECRET_ACCESS_KEY: 'a-real-storage-value',
  S3_UPLOAD_ACCESS_KEY_ID: 'upload',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'another-real-storage-value',
  SESSION_LOCAL_KEK: undefined,
  CRYPTO_KEY_PROVIDER: 'transit',
};

const problems = (environment: Record<string, string | undefined>): string => {
  try {
    loadConfig(environment);
    return '';
  } catch (error) {
    if (!(error instanceof ConfigValidationError)) throw error;
    return error.message;
  }
};

describe('production configuration with the key store', () => {
  it('loads completely', () => {
    const config = loadConfig(production);

    expect(config.auth?.keyProvider).toBe('managed');
    expect(config.crypto.provider).toBe('transit');
    expect(config.keyStore).toEqual({
      url: 'https://key-store.example.test:8200',
      caFile: null,
      mount: 'transit',
      timeoutMs: 3000,
      sessionTokenFile: TOKEN_FILES.SESSION_KEY_STORE_TOKEN_FILE,
      dataTokenFile: TOKEN_FILES.DATA_KEY_STORE_TOKEN_FILE,
    });
  });

  it.each<[string, Record<string, string | undefined>, string]>([
    ['no store address', { KEY_STORE_URL: undefined }, 'KEY_STORE_URL'],
    ['no session token', { SESSION_KEY_STORE_TOKEN_FILE: undefined }, 'SESSION_KEY_STORE_TOKEN'],
    ['no data token', { DATA_KEY_STORE_TOKEN_FILE: undefined }, 'DATA_KEY_STORE_TOKEN'],
    [
      'one token for both',
      { DATA_KEY_STORE_TOKEN_FILE: TOKEN_FILES.SESSION_KEY_STORE_TOKEN_FILE },
      'separate access policies',
    ],
    ['a plain connection', { KEY_STORE_URL: 'http://key-store:8200' }, 'must use https'],
    ['a path in the address', { KEY_STORE_URL: 'https://key-store:8200/v1' }, 'origin only'],
    ['local session keys', { SESSION_KEY_PROVIDER: 'local' }, 'must not be "local"'],
    ['development data keys', { CRYPTO_KEY_PROVIDER: 'development' }, 'must be "transit"'],
    ['no data key provider', { CRYPTO_KEY_PROVIDER: undefined }, 'must be "transit"'],
  ])('refuses %s', (_case, override, expected) => {
    expect(problems({ ...production, ...override })).toContain(expected);
  });

  it('ignores the store where no provider uses it', () => {
    const config = loadConfig({
      ...authTestEnvironment,
      SESSION_KEY_PROVIDER: 'local',
      CRYPTO_KEY_PROVIDER: undefined,
      DEPLOYMENT_PROFILE: 'local',
      DATABASE_URL: production.DATABASE_URL,
    });

    expect(config.keyStore).toBeNull();
  });

  it('has no variable that holds a token', () => {
    const config = loadConfig({
      ...production,
      KEY_STORE_TOKEN: 's.value',
      VAULT_TOKEN: 's.value',
    });

    expect(JSON.stringify(config.keyStore)).not.toContain('s.value');
  });
});
