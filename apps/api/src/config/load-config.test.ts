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
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
} as const;

const validEnvironment = {
  DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
  DEPLOYMENT_PROFILE: 'local', // explicit: an unset profile fails closed to production
} as const;

const validEnvironmentFor = () => ({ ...validEnvironment });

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

describe('loadConfig', () => {
  it('applies documented defaults when only required variables are set', () => {
    const config = loadConfig(validEnvironment);

    expect(config).toMatchObject({
      nodeEnv: 'development',
      isProduction: false,
      logLevel: 'info',
      swaggerUiEnabled: true,
      server: { host: '0.0.0.0', port: 3000 },
      database: { poolMax: 10, connectTimeoutMs: 5000, statementTimeoutMs: 10000 },
    });
  });

  it('coerces numeric variables from strings', () => {
    const config = loadConfig({ ...validEnvironment, PORT: '8080', DATABASE_POOL_MAX: '4' });

    expect(config.server.port).toBe(8080);
    expect(config.database.poolMax).toBe(4);
  });

  it('disables Swagger UI in production', () => {
    const config = loadConfig({
      ...validEnvironment,
      ...storageEnvironment,
      ...authTestEnvironment,
      NODE_ENV: 'production',
      DEPLOYMENT_PROFILE: 'production',
      ...TEST_SCANNER,
      ...TEST_INSTALLATION,
      TELEMETRY_MODE: 'off',
    });

    expect(config.isProduction).toBe(true);
    expect(config.swaggerUiEnabled).toBe(false);
  });

  it('reports a missing required variable by name', () => {
    const error = captureError({});

    expect(error.issues).toEqual([
      { variable: 'DATABASE_URL', problem: 'is required but not set' },
    ]);
    expect(error.message).toContain('DATABASE_URL: is required but not set');
  });

  it('lists every invalid variable in one error, not just the first', () => {
    const error = captureError({
      DATABASE_URL: 'mysql://localhost/db',
      PORT: '70000',
      NODE_ENV: 'staging',
      LOG_LEVEL: 'loud',
    });

    expect(error.issues.map((issue) => issue.variable).sort()).toEqual([
      'DATABASE_URL',
      'LOG_LEVEL',
      'NODE_ENV',
      'PORT',
    ]);
    expect(error.message).toContain('4 problem(s)');
  });

  it('rejects a non-numeric port instead of falling back to the default', () => {
    const error = captureError({ ...validEnvironment, PORT: 'abc' });

    expect(error.issues.map((issue) => issue.variable)).toEqual(['PORT']);
  });

  it('treats an empty string as set-but-invalid, not as missing', () => {
    const error = captureError({ DATABASE_URL: '', DEPLOYMENT_PROFILE: 'local' });

    expect(error.issues).toHaveLength(1);
    expect(error.issues[0]?.problem).not.toBe('is required but not set');
  });

  it('defaults the readiness timeout to 2000 ms and validates its range', () => {
    expect(loadConfig(validEnvironment).readinessTimeoutMs).toBe(2000);
    expect(
      captureError({ ...validEnvironment, READINESS_TIMEOUT_MS: '5' }).issues[0]?.variable,
    ).toBe('READINESS_TIMEOUT_MS');
  });
});

describe('TRUST_PROXY_HOPS', () => {
  it('defaults to 0 (trust no proxy)', () => {
    expect(loadConfig(validEnvironmentFor()).trustProxyHops).toBe(0);
  });

  it.each(['0', '1', '2', '5'])('accepts %s', (hops) => {
    expect(loadConfig({ ...validEnvironmentFor(), TRUST_PROXY_HOPS: hops }).trustProxyHops).toBe(
      Number(hops),
    );
  });

  it.each(['6', '-1', '1.5', 'abc', ''])('rejects %j at startup', (hops) => {
    const error = captureError({ ...validEnvironmentFor(), TRUST_PROXY_HOPS: hops });

    expect(error.issues.map((issue) => issue.variable)).toEqual(['TRUST_PROXY_HOPS']);
  });
});

describe('production configuration guard', () => {
  const production = {
    NODE_ENV: 'production',
    DEPLOYMENT_PROFILE: 'production',
    ...TEST_SCANNER,
    ...TEST_INSTALLATION,
    TELEMETRY_MODE: 'off',
    ...storageEnvironment,
    ...authTestEnvironment,
  } as const;
  const runtimeUrl = 'postgres://pm_app:S3cure-pw@db.internal:5432/pm?sslmode=verify-full';

  it('accepts the runtime role with a real password, including on localhost', () => {
    expect(() =>
      loadConfig({
        ...production,
        DATABASE_URL: 'postgres://pm_app:S3cure-pw@localhost:5432/pm?sslmode=verify-full',
      }),
    ).not.toThrow();
  });

  it('rejects the migration owner role', () => {
    const error = captureError({
      ...production,
      DATABASE_URL: 'postgres://pm_migrator:S3cure-pw@db.internal:5432/pm?sslmode=verify-full',
    });

    expect(error.issues).toEqual([
      {
        variable: 'DATABASE_URL',
        problem: expect.stringContaining('migration owner role') as unknown,
      },
    ]);
  });

  it.each(['pm_app_dev', 'pm_migrator_dev', 'postgres_dev'])(
    'rejects the development default password %s',
    (password) => {
      const error = captureError({
        ...production,
        DATABASE_URL: `postgres://pm_app:${password}@db.internal:5432/pm?sslmode=verify-full`,
      });

      expect(error.issues[0]?.problem).toContain('development default password');
    },
  );

  it.each([
    ['DATABASE_URL', 'postgres://pm_app:q79z@db.internal:5432/pm?sslmode=verify-full'],
    ['VALKEY_URL', 'rediss://:q79z@valkey:6379'],
    ['SESSION_VALKEY_URL', 'rediss://:q79z@session-valkey:6379'],
    ['S3_SECRET_ACCESS_KEY', 'q79z'],
    ['S3_UPLOAD_SECRET_ACCESS_KEY', 'q79z'],
    ['OIDC_CLIENT_SECRET', 'q79z'],
  ])('refuses a password too short to redact in %s', (variable, value) => {
    const error = captureError({ ...production, DATABASE_URL: runtimeUrl, [variable]: value });

    expect(error.issues.map((issue) => issue.variable)).toContain(variable);
    expect(error.message).toContain('at least 6 characters');
    expect(error.message).not.toContain('q79z');
  });

  it('never echoes the offending value in the error', () => {
    const error = captureError({
      ...production,
      DATABASE_URL:
        'postgres://pm_migrator:pm_migrator_dev@db.internal:5432/pm?sslmode=verify-full',
    });

    expect(error.message).not.toContain('pm_migrator_dev');
    expect(error.message).not.toContain('db.internal');
  });

  it('refuses to start in production while the migration URL is still set', () => {
    const error = captureError({
      ...production,
      DATABASE_URL: runtimeUrl,
      DATABASE_MIGRATION_URL:
        'postgres://pm_migrator:S3cure-pw@db.internal:5432/pm?sslmode=verify-full',
    });

    expect(error.issues).toEqual([
      {
        variable: 'DATABASE_MIGRATION_URL',
        problem: expect.stringContaining('must be unset') as unknown,
      },
    ]);
    expect(error.message).not.toContain('S3cure-pw');
  });

  it('treats a blank migration URL in production as unset', () => {
    expect(() =>
      loadConfig({ ...production, DATABASE_URL: runtimeUrl, DATABASE_MIGRATION_URL: '' }),
    ).not.toThrow();
  });

  it('allows the migration URL outside production (local development and tests)', () => {
    expect(() =>
      loadConfig({
        ...validEnvironmentFor(),
        DATABASE_MIGRATION_URL:
          'postgres://pm_migrator:pm_migrator_dev@localhost:5432/pm?sslmode=verify-full',
      }),
    ).not.toThrow();
  });

  it('allows the same URL outside production', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        DEPLOYMENT_PROFILE: 'local',
        DATABASE_URL:
          'postgres://pm_migrator:pm_migrator_dev@localhost:5432/pm?sslmode=verify-full',
      }),
    ).not.toThrow();
  });
});

describe('DEPLOYMENT_PROFILE', () => {
  it('defaults to local only under NODE_ENV=test, and fails closed to production otherwise', () => {
    const url = validEnvironment.DATABASE_URL;

    expect(loadConfig({ DATABASE_URL: url, NODE_ENV: 'test' }).deploymentProfile).toBe('local');
    expect(
      loadConfig({
        DATABASE_URL: url,
        TELEMETRY_MODE: 'off',
        ...storageEnvironment,
        ...TEST_INSTALLATION,
        ...authTestEnvironment,
      }).deploymentProfile,
    ).toBe('production');
  });

  it.each(['local', 'demo', 'production'])('accepts %s', (profile) => {
    expect(
      loadConfig({
        ...validEnvironmentFor(),
        ...storageEnvironment,
        ...authTestEnvironment,
        TELEMETRY_MODE: 'off',
        ...TEST_INSTALLATION,
        DEPLOYMENT_PROFILE: profile,
      }).deploymentProfile,
    ).toBe(profile);
  });

  it.each(['staging', 'Demo', 'prod', ''])('rejects %j at startup', (profile) => {
    const error = captureError({ ...validEnvironmentFor(), DEPLOYMENT_PROFILE: profile });

    expect(error.issues.map((issue) => issue.variable)).toEqual(['DEPLOYMENT_PROFILE']);
  });
});

describe('object storage (generic S3) configuration', () => {
  const complete = {
    S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
    S3_REGION: 'auto',
    S3_BUCKET: 'pm-demo',
    S3_ACCESS_KEY_ID: 'key-id',
    S3_SECRET_ACCESS_KEY: 'key-value',
  } as const;

  it('is null when no S3 variable is set', () => {
    expect(loadConfig(validEnvironmentFor()).objectStorage).toBeNull();
  });

  it('treats blank values as not set', () => {
    const blank = { S3_ENDPOINT: '', S3_REGION: ' ', S3_BUCKET: '' };

    expect(loadConfig({ ...validEnvironmentFor(), ...blank }).objectStorage).toBeNull();
  });

  it('maps a complete configuration, with path-style off by default', () => {
    expect(loadConfig({ ...validEnvironmentFor(), ...complete }).objectStorage).toEqual({
      endpoint: 'https://acct.r2.cloudflarestorage.com',
      region: 'auto',
      bucket: 'pm-demo',
      accessKeyId: 'key-id',
      secretAccessKey: 'key-value',
      forcePathStyle: false,
      upload: { accessKeyId: 'key-id', secretAccessKey: 'key-value' },
    });
  });

  it('allows the endpoint to be omitted (AWS S3) and path-style to be enabled (MinIO)', () => {
    const { S3_ENDPOINT: _omitted, ...withoutEndpoint } = complete;
    const config = loadConfig({
      ...validEnvironmentFor(),
      ...withoutEndpoint,
      S3_FORCE_PATH_STYLE: 'true',
    });

    expect(config.objectStorage?.endpoint).toBeUndefined();
    expect(config.objectStorage?.forcePathStyle).toBe(true);
  });

  it('names every missing key when the configuration is partial', () => {
    const error = captureError({ ...validEnvironmentFor(), S3_BUCKET: 'pm-demo' });

    expect(error.issues.map((issue) => issue.variable).sort()).toEqual([
      'S3_ACCESS_KEY_ID',
      'S3_REGION',
      'S3_SECRET_ACCESS_KEY',
    ]);
  });

  it('rejects an endpoint that is not an http(s) URL and never echoes the key value', () => {
    const error = captureError({
      ...validEnvironmentFor(),
      ...complete,
      S3_ENDPOINT: 'ftp://nope',
    });

    expect(error.issues.map((issue) => issue.variable)).toEqual(['S3_ENDPOINT']);
    expect(error.message).not.toContain('key-value');
  });

  it('rejects an unknown S3_FORCE_PATH_STYLE value', () => {
    const error = captureError({
      ...validEnvironmentFor(),
      ...complete,
      S3_FORCE_PATH_STYLE: 'yes',
    });

    expect(error.issues.map((issue) => issue.variable)).toEqual(['S3_FORCE_PATH_STYLE']);
  });
});

describe('drawing conversion', () => {
  it('accepts no DXF upload until it is switched on', () => {
    const off = loadConfig(validEnvironment).attachments;
    const on = loadConfig({ ...validEnvironment, DRAWING_CONVERSION_ENABLED: 'true' }).attachments;

    expect(off.allowedContentTypes).not.toContain('image/vnd.dxf');
    expect(off.drawingConversion).toBe(false);
    expect(on.allowedContentTypes).toContain('image/vnd.dxf');
    expect(on.drawingConversion).toBe(true);
  });
});
