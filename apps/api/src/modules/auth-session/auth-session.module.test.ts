import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { loadConfig } from '../../config/index.js';
import type { KeyStore } from '../../platform/crypto/key-store/key-store.js';
import type { TransitClient } from '../../platform/crypto/key-store/transit-client.js';
import { AuthSessionModule } from './auth-session.module.js';
import { SESSION_KEY_PROVIDER } from './ports/session-key-provider.port.js';

const noStore: KeyStore = { sessions: null, personData: null };

const authFor = (provider: 'local' | 'managed') => {
  const { auth } = loadConfig({
    DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
    DEPLOYMENT_PROFILE: 'local',
    PUBLIC_ORIGIN: 'https://app.example.test',
    OIDC_ISSUER_URL: 'https://idp.example.test/realms/pm',
    OIDC_CLIENT_ID: 'pm-web',
    OIDC_CLIENT_SECRET: 'module-test-only-value',
    SESSION_VALKEY_URL: 'redis://valkey.example.test:6379',
    SESSION_KEY_PROVIDER: provider,
    KEY_STORE_URL: 'https://key-store.example.test:8200',
    SESSION_KEY_STORE_TOKEN_FILE: '/run/secrets/session-key-token',
    SESSION_LOCAL_KEK: randomBytes(32).toString('base64'),
    AUTH_IP_PEPPER: 'module-test-pepper-of-sixteen',
  });
  if (auth === null) throw new Error('expected the module to be configured');
  return auth;
};

const keyProviderFactory = (provider: 'local' | 'managed'): ((store: KeyStore) => unknown) => {
  const found = AuthSessionModule.register(authFor(provider)).providers?.find(
    (entry) =>
      typeof entry === 'object' && 'provide' in entry && entry.provide === SESSION_KEY_PROVIDER,
  );
  return (found as { useFactory: (store: KeyStore) => unknown }).useFactory;
};

describe('the session key provider', () => {
  it('refuses to start with `managed` without a key store, and never falls back to a local key', () => {
    expect(() => keyProviderFactory('managed')(noStore)).toThrow(/KEY_STORE_URL/);
  });

  it('builds the key store provider', () => {
    const store = { sessions: createStub<TransitClient>({}), personData: null };

    expect(keyProviderFactory('managed')(store)).toHaveProperty('name', 'transit');
  });

  it('builds the local provider', () => {
    expect(keyProviderFactory('local')(noStore)).toHaveProperty('name', 'local');
  });
});
