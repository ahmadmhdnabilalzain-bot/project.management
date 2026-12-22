import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config/index.js';
import { AuthSessionModule } from './auth-session.module.js';
import { SESSION_KEY_PROVIDER } from './ports/session-key-provider.port.js';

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
    SESSION_LOCAL_KEK: randomBytes(32).toString('base64'),
    AUTH_IP_PEPPER: 'module-test-pepper-of-sixteen',
  });
  if (auth === null) throw new Error('expected the module to be configured');
  return auth;
};

const keyProviderFactory = (provider: 'local' | 'managed'): (() => unknown) => {
  const found = AuthSessionModule.register(authFor(provider)).providers?.find(
    (entry) =>
      typeof entry === 'object' && 'provide' in entry && entry.provide === SESSION_KEY_PROVIDER,
  );
  return (found as { useFactory: () => unknown }).useFactory;
};

describe('the session key provider', () => {
  it('refuses to start with `managed` while no adapter exists, naming ADR-0011', () => {
    expect(keyProviderFactory('managed')).toThrow(/managed key adapter.*ADR-0011/);
  });

  it('builds the local provider', () => {
    expect(keyProviderFactory('local')()).toBeDefined();
  });
});
