import { describe, expect, it } from 'vitest';
import { ConfigValidationError, loadConfig } from './load-config.js';

/** Object storage is mandatory in production (attachments); dummy values, never real credentials. */
const storageEnvironment = {
  STORAGE_BUCKET: 'pm-files',
  STORAGE_ACCESS_KEY_ID: 'test-key-id',
  STORAGE_SECRET_ACCESS_KEY: 'test-secret-value',
} as const;

const validEnvironment = {
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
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
      NODE_ENV: 'production',
      DEPLOYMENT_PROFILE: 'production',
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

  it.each(['0', '1', '2'])('accepts %s', (hops) => {
    expect(loadConfig({ ...validEnvironmentFor(), TRUST_PROXY_HOPS: hops }).trustProxyHops).toBe(
      Number(hops),
    );
  });

  it.each(['3', '-1', '1.5', 'abc', ''])('rejects %j at startup', (hops) => {
    const error = captureError({ ...validEnvironmentFor(), TRUST_PROXY_HOPS: hops });

    expect(error.issues.map((issue) => issue.variable)).toEqual(['TRUST_PROXY_HOPS']);
  });
});

describe('production configuration guard', () => {
  const production = { NODE_ENV: 'production', ...storageEnvironment } as const;

  it('accepts the runtime role with a real password, including on localhost', () => {
    expect(() =>
      loadConfig({ ...production, DATABASE_URL: 'postgres://pm_app:S3cure-pw@localhost:5432/pm' }),
    ).not.toThrow();
  });

  it('rejects the migration owner role', () => {
    const error = captureError({
      ...production,
      DATABASE_URL: 'postgres://pm_migrator:S3cure-pw@db.internal:5432/pm',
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
        DATABASE_URL: `postgres://pm_app:${password}@db.internal:5432/pm`,
      });

      expect(error.issues[0]?.problem).toContain('development default password');
    },
  );

  it('never echoes the offending value in the error', () => {
    const error = captureError({
      ...production,
      DATABASE_URL: 'postgres://pm_migrator:pm_migrator_dev@db.internal:5432/pm',
    });

    expect(error.message).not.toContain('pm_migrator_dev');
    expect(error.message).not.toContain('db.internal');
  });

  it('allows the same URL outside production', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        DEPLOYMENT_PROFILE: 'local',
        DATABASE_URL: 'postgres://pm_migrator:pm_migrator_dev@localhost:5432/pm',
      }),
    ).not.toThrow();
  });
});
