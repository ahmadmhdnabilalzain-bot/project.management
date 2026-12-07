import { describe, expect, it } from 'vitest';
import { ConfigValidationError, loadConfig } from './load-config.js';

const validEnvironment = {
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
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
    const config = loadConfig({ ...validEnvironment, NODE_ENV: 'production' });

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
    const error = captureError({ DATABASE_URL: '' });

    expect(error.issues).toHaveLength(1);
    expect(error.issues[0]?.problem).not.toBe('is required but not set');
  });
});
