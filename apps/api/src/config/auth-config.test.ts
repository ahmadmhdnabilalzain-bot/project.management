import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { ConfigValidationError, loadConfig } from './index.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const base = {
  DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
  NODE_ENV: 'test',
} as const;
// Random per run, so no key-looking literal is committed.
const kek = randomBytes(32).toString('base64');
const auth = {
  PUBLIC_ORIGIN: 'http://localhost:5173',
  OIDC_ISSUER_URL: 'http://localhost:8081/realms/pm',
  OIDC_CLIENT_ID: 'pm-web',
  OIDC_CLIENT_SECRET: 'pm-web-dev-client-secret',
  SESSION_VALKEY_URL: 'rediss://localhost:6379',
  SESSION_LOCAL_KEK: kek,
  AUTH_IP_PEPPER: 'a-pepper-of-sixteen-chars-or-more',
};

const keyStore = {
  KEY_STORE_URL: 'https://key-store.example.test:8200',
  SESSION_KEY_STORE_TOKEN_FILE: '/run/secrets/session-key-token',
};

describe('browser session configuration (ADR-0011)', () => {
  it('leaves the module off when no variable is set', () => {
    expect(loadConfig(base).auth).toBeNull();
  });

  it('builds the settings with the documented defaults', () => {
    const config = loadConfig({ ...base, ...auth });

    expect(config.auth).toMatchObject({
      publicOrigin: 'http://localhost:5173',
      idleSeconds: 1_800,
      absoluteSeconds: 43_200,
      maxSessionsPerIdentity: 5,
      stepUpMaxAgeSeconds: 300,
      clockLeewaySeconds: 30,
      maxPendingLoginTransactions: 50_000,
      keyProvider: 'local',
    });
    expect(config.auth?.localKeyEncryptionKey).toHaveLength(32);
  });

  it('leaves the module off when only the OIDC client settings are present (the Helm chart today)', () => {
    const config = loadConfig({
      ...base,
      OIDC_ISSUER_URL: auth.OIDC_ISSUER_URL,
      OIDC_CLIENT_ID: auth.OIDC_CLIENT_ID,
      OIDC_CLIENT_SECRET: auth.OIDC_CLIENT_SECRET,
    });
    expect(config.auth).toBeNull();
  });

  it('refuses a partial set and names every missing variable', () => {
    const attempt = () => loadConfig({ ...base, PUBLIC_ORIGIN: auth.PUBLIC_ORIGIN });

    expect(attempt).toThrow(ConfigValidationError);
    expect(attempt).toThrow(/OIDC_ISSUER_URL[\s\S]*OIDC_CLIENT_SECRET[\s\S]*SESSION_VALKEY_URL/);
  });

  it.each([
    ['a path', 'http://localhost:5173/app'],
    ['a trailing slash', 'http://localhost:5173/'],
  ])('refuses an origin with %s', (_label, origin) => {
    expect(() => loadConfig({ ...base, ...auth, PUBLIC_ORIGIN: origin })).toThrow(
      /PUBLIC_ORIGIN.*origin only/,
    );
  });

  it('refuses a clock leeway above 60 seconds', () => {
    expect(() => loadConfig({ ...base, ...auth, CLOCK_LEEWAY_SECONDS: '61' })).toThrow(
      /CLOCK_LEEWAY_SECONDS/,
    );
  });

  it('refuses an idle timeout longer than the absolute lifetime', () => {
    expect(() =>
      loadConfig({
        ...base,
        ...auth,
        SESSION_IDLE_SECONDS: '3600',
        SESSION_ABSOLUTE_SECONDS: '1800',
      }),
    ).toThrow(/SESSION_IDLE_SECONDS.*SESSION_ABSOLUTE_SECONDS/);
  });

  it('refuses a key-encryption key that is not 32 bytes', () => {
    expect(() =>
      loadConfig({ ...base, ...auth, SESSION_LOCAL_KEK: Buffer.from('short').toString('base64') }),
    ).toThrow(/SESSION_LOCAL_KEK.*32 bytes/);
  });

  it('refuses a short address-hash pepper', () => {
    expect(() => loadConfig({ ...base, ...auth, AUTH_IP_PEPPER: 'short' })).toThrow(
      /AUTH_IP_PEPPER/,
    );
  });

  describe('outside the local profile', () => {
    const demo = {
      ...base,
      ...auth,
      DEPLOYMENT_PROFILE: 'demo',
      S3_REGION: 'auto',
      S3_BUCKET: 'pm-files',
      S3_ACCESS_KEY_ID: 'test-key-id',
      S3_SECRET_ACCESS_KEY: 'test-secret-value',
      S3_UPLOAD_ACCESS_KEY_ID: 'test-upload-key-id',
      S3_UPLOAD_SECRET_ACCESS_KEY: 'test-upload-secret-value',
      PUBLIC_ORIGIN: 'https://demo.example.test',
      OIDC_ISSUER_URL: 'https://idp.example.test/realms/pm',
    };

    it('accepts the local key provider in the demo profile', () => {
      expect(loadConfig(demo).auth?.keyProvider).toBe('local');
    });

    it('refuses a session Valkey that is the queue Valkey', () => {
      expect(() => loadConfig({ ...demo, VALKEY_URL: demo.SESSION_VALKEY_URL })).toThrow(
        /SESSION_VALKEY_URL.*different Valkey instance/,
      );
      expect(() =>
        loadConfig({ ...demo, VALKEY_URL: 'rediss://queues.example.test:6379' }),
      ).not.toThrow();
    });

    it.each([
      ['another database number', 'rediss://queues.example.test:6379/1'],
      ['the database number 0', 'rediss://queues.example.test:6379/0'],
      ['another password', 'rediss://:other-value@queues.example.test:6379'],
      ['the default port left out', 'rediss://queues.example.test'],
      ['other letter case', 'rediss://QUEUES.example.test.:6379'],
    ])('refuses a session Valkey on the server of the queues: %s', (_what, sessions) => {
      const env = {
        ...demo,
        VALKEY_URL: 'rediss://queues.example.test:6379',
        SESSION_VALKEY_URL: sessions,
      };

      expect(() => loadConfig(env)).toThrow(/SESSION_VALKEY_URL.*different Valkey instance/);
    });

    it('accepts another port of the same host', () => {
      const env = {
        ...demo,
        VALKEY_URL: 'rediss://queues.example.test:6379',
        SESSION_VALKEY_URL: 'rediss://queues.example.test:6380',
      };

      expect(() => loadConfig(env)).not.toThrow();
    });

    it('requires https', () => {
      expect(() => loadConfig({ ...demo, PUBLIC_ORIGIN: 'http://demo.example.test' })).toThrow(
        /PUBLIC_ORIGIN.*https/,
      );
    });

    it('requires an https identity provider', () => {
      expect(() =>
        loadConfig({ ...demo, OIDC_ISSUER_URL: 'http://idp.example.test/realms/pm' }),
      ).toThrow(/OIDC_ISSUER_URL.*https/);
    });

    it('refuses the local key provider in production, naming ADR-0011 and what to set instead', () => {
      const attempt = () => loadConfig({ ...demo, DEPLOYMENT_PROFILE: 'production' });
      expect(attempt).toThrow(/SESSION_KEY_PROVIDER.*ADR-0011.*KEY_STORE_URL/);
      expect(() =>
        loadConfig({
          ...demo,
          DEPLOYMENT_PROFILE: 'production',
          ...TEST_SCANNER,
          ...TEST_INSTALLATION,
          // Production has no default for telemetry (ADR-0018).
          TELEMETRY_MODE: 'off',
          SESSION_KEY_PROVIDER: 'managed',
          ...keyStore,
          CRYPTO_KEY_PROVIDER: 'transit',
          DATA_KEY_STORE_TOKEN_FILE: '/run/secrets/data-key-token',
          CRYPTO_ESCROW_KEY_FILE: '/run/secrets/escrow.key',
          OIDC_CLIENT_SECRET: 'a-real-production-client-secret',
        }),
      ).not.toThrow();
      expect(loadConfig(demo).auth?.keyProvider).toBe('local');
    });

    it('needs the key-encryption key only for the local provider', () => {
      const { SESSION_LOCAL_KEK: _k, ...noKek } = demo;
      expect(() => loadConfig(noKek)).toThrow(/SESSION_LOCAL_KEK.*required when/);
      const managed = { ...noKek, SESSION_KEY_PROVIDER: 'managed', ...keyStore };
      expect(() => loadConfig(managed)).not.toThrow();
    });

    it('refuses the dev client secret in production', () => {
      expect(() =>
        loadConfig({
          ...demo,
          DEPLOYMENT_PROFILE: 'production',
          ...TEST_SCANNER,
          OIDC_CLIENT_SECRET: 'pm-web-dev-client-secret',
        }),
      ).toThrow(/OIDC_CLIENT_SECRET.*local-development default/);
    });

    it('requires the whole module in demo and production, so it is never silently off', () => {
      const {
        PUBLIC_ORIGIN: _o,
        SESSION_VALKEY_URL: _v,
        SESSION_LOCAL_KEK: _k,
        AUTH_IP_PEPPER: _p,
        ...partial
      } = demo;
      for (const DEPLOYMENT_PROFILE of ['demo', 'production']) {
        expect(() => loadConfig({ ...partial, DEPLOYMENT_PROFILE })).toThrow(
          /PUBLIC_ORIGIN.*every profile except local/,
        );
      }
    });
  });
});
