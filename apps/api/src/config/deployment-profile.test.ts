import { authTestEnvironment } from './auth-test-environment.js';
import { describe, expect, it } from 'vitest';
import { ConfigValidationError, loadConfig } from './load-config.js';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

/** Object storage is mandatory in production (attachments); dummy values, never real credentials. */
const storageEnvironment = {
  ...TEST_SCANNER,
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'test-key-id',
  S3_SECRET_ACCESS_KEY: 'test-secret-value',
  // The browser-session settings are mandatory outside `local` too (ADR-0011).
  ...authTestEnvironment,
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
} as const;

function captureError(environment: Record<string, string | undefined>): ConfigValidationError {
  try {
    loadConfig(environment);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected loadConfig to throw');
}

describe('DEPLOYMENT_PROFILE in production', () => {
  const production = {
    DATABASE_URL: 'postgres://pm_app:S3cure-pw@db.internal:5432/pm?sslmode=verify-full',
    NODE_ENV: 'production',
    ...TEST_INSTALLATION,
    TELEMETRY_MODE: 'off',
    ...storageEnvironment,
    ...authTestEnvironment,
  } as const;

  it('refuses to start when NODE_ENV=production and the profile is not set', () => {
    const error = captureError(production);

    expect(error.issues.map((issue) => issue.variable)).toEqual(['DEPLOYMENT_PROFILE']);
  });

  it('says why and which values are allowed, instead of a generic "required" message', () => {
    const problem = captureError(production).issues[0]?.problem ?? '';

    expect(problem).toContain('NODE_ENV=production');
    expect(problem).toContain('demo, production');
    expect(problem).not.toBe('is required but not set');
  });

  it('refuses an explicit "local" profile in production', () => {
    const error = captureError({ ...production, DEPLOYMENT_PROFILE: 'local' });

    expect(error.issues).toEqual([
      {
        variable: 'DEPLOYMENT_PROFILE',
        problem: 'must not be "local" when NODE_ENV is production',
      },
    ]);
  });

  it.each(['', ' ', 'staging'])(
    'refuses a blank or unknown profile (%j) in production',
    (profile) => {
      const error = captureError({ ...production, DEPLOYMENT_PROFILE: profile });

      expect(error.issues.map((issue) => issue.variable)).toEqual(['DEPLOYMENT_PROFILE']);
    },
  );

  it.each(['demo', 'production'])('starts with an explicit %s profile', (profile) => {
    expect(loadConfig({ ...production, DEPLOYMENT_PROFILE: profile }).deploymentProfile).toBe(
      profile,
    );
  });

  it('does not require the profile outside production', () => {
    expect(() => loadConfig({ ...production, NODE_ENV: 'development' })).not.toThrow();
    expect(() =>
      loadConfig({ DATABASE_URL: production.DATABASE_URL, NODE_ENV: 'test' }),
    ).not.toThrow();
  });

  it('reports the missing profile together with other production problems', () => {
    const error = captureError({
      ...production,
      DATABASE_URL: 'postgres://pm_migrator:S3cure-pw@db.internal:5432/pm?sslmode=verify-full',
    });

    expect(error.issues.map((issue) => issue.variable).sort()).toEqual([
      'DATABASE_URL',
      'DEPLOYMENT_PROFILE',
    ]);
  });
});

describe('SECURITY_LOG_CLIENT_IP', () => {
  const base = {
    DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
    NODE_ENV: 'test',
  };
  const production = {
    ...base,
    ...TEST_SCANNER,
    NODE_ENV: 'production',
    ...TEST_INSTALLATION,
    TELEMETRY_MODE: 'off',
    S3_ENDPOINT: 'https://localhost:9000',
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'pm',
    S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's-fixture',
    ...authTestEnvironment,
    S3_UPLOAD_ACCESS_KEY_ID: 'u',
    S3_UPLOAD_SECRET_ACCESS_KEY: 'v-fixture',
  };

  it('defaults to true in production and false in local and demo', () => {
    expect(
      loadConfig({ ...production, DEPLOYMENT_PROFILE: 'production' }).securityLogClientIp,
    ).toBe(true);
    expect(loadConfig({ ...production, DEPLOYMENT_PROFILE: 'demo' }).securityLogClientIp).toBe(
      false,
    );
    expect(loadConfig({ ...base, DEPLOYMENT_PROFILE: 'local' }).securityLogClientIp).toBe(false);
  });

  it('honours an explicit value and treats blank as unset', () => {
    expect(loadConfig({ ...base, SECURITY_LOG_CLIENT_IP: 'true' }).securityLogClientIp).toBe(true);
    expect(loadConfig({ ...base, SECURITY_LOG_CLIENT_IP: ' ' }).securityLogClientIp).toBe(false);
  });

  it('rejects any other value, naming the variable', () => {
    expect(() => loadConfig({ ...base, SECURITY_LOG_CLIENT_IP: 'yes' })).toThrow(
      /SECURITY_LOG_CLIENT_IP/,
    );
  });
});

describe('production guards follow the effective profile, whatever NODE_ENV is', () => {
  const unsetNodeEnv = {
    ...TEST_INSTALLATION,
    DATABASE_URL: 'postgres://pm_app:S3cure-pw@db.internal:5432/pm?sslmode=verify-full',
    TELEMETRY_MODE: 'off',
    ...storageEnvironment,
  } as const;

  it.each([
    ['DATABASE_URL', 'postgres://pm_migrator:S3cure-pw@db.internal:5432/pm?sslmode=verify-full'],
    ['DATABASE_URL', 'postgres://pm_app:pm_app_dev@db.internal:5432/pm?sslmode=verify-full'],
    ['DATABASE_URL', 'postgres://pm_relay:S3cure-pw@db.internal:5432/pm?sslmode=verify-full'],
    [
      'DATABASE_MIGRATION_URL',
      'postgres://pm_migrator:S3cure-pw@db.internal:5432/pm?sslmode=verify-full',
    ],
    ['S3_SECRET_ACCESS_KEY', 'minio_dev_password'],
  ])('refuses an unsafe %s when only the profile says production', (variable, value) => {
    const error = captureError({
      ...unsetNodeEnv,
      DEPLOYMENT_PROFILE: 'production',
      ...TEST_SCANNER,
      ...TEST_INSTALLATION,
      [variable]: value,
    });

    expect(error.issues.map((issue) => issue.variable)).toEqual([variable]);
  });

  it.each([
    ['production', undefined],
    ['production', 'development'],
    ['demo', 'development'],
    ['demo', 'test'],
    [undefined, 'development'],
  ])('disables Swagger UI for profile %s with NODE_ENV %s', (profile, nodeEnv) => {
    const config = loadConfig({
      ...unsetNodeEnv,
      DEPLOYMENT_PROFILE: profile,
      NODE_ENV: nodeEnv,
    });

    expect(config.swaggerUiEnabled).toBe(false);
  });

  it.each(['development', 'test', undefined])(
    'keeps Swagger UI and the dev defaults in the local profile with NODE_ENV %s',
    (nodeEnv) => {
      const config = loadConfig({
        DATABASE_URL: 'postgres://pm_app:pm_app_dev@localhost:5432/pm?sslmode=verify-full',
        DEPLOYMENT_PROFILE: 'local',
        NODE_ENV: nodeEnv,
      });

      expect(config.swaggerUiEnabled).toBe(true);
    },
  );
});

describe('a database URL that cannot be read, outside the local profile', () => {
  const production = {
    DATABASE_URL: 'postgres://pm_app:S3cure-pw@db.internal:5432/pm?sslmode=verify-full',
    NODE_ENV: 'production',
    DEPLOYMENT_PROFILE: 'production',
    ...TEST_SCANNER,
    ...TEST_INSTALLATION,
    TELEMETRY_MODE: 'off',
    ...storageEnvironment,
  } as const;

  it.each([
    ['DATABASE_URL', ''],
    ['DATABASE_URL', ' '],
    ['DATABASE_URL', 'not-a-url-S3cure-pw'],
    ['EVENTS_RELAY_DATABASE_URL', ''],
    ['EVENTS_RELAY_DATABASE_URL', 'not-a-url-S3cure-pw'],
  ])('is a named configuration problem (%s = %j), never showing the value', (variable, value) => {
    const error = captureError({ ...production, [variable]: value });

    expect(error.issues.map((issue) => issue.variable)).toEqual([variable]);
    expect(error.message).not.toContain('S3cure-pw');
  });
});
