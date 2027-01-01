import { authTestEnvironment } from './auth-test-environment.js';
import { describe, expect, it } from 'vitest';
import { ConfigValidationError, loadConfig } from './load-config.js';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const base = {
  DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
  DEPLOYMENT_PROFILE: 'local', // not production: no object storage needed here
} as const;

function problems(environment: Record<string, string | undefined>): string[] {
  try {
    loadConfig(environment);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      return error.issues.map((issue) => `${issue.variable}: ${issue.problem}`);
    }
    throw error;
  }
  throw new Error('expected loadConfig to throw');
}

describe('event transport configuration (ADR-0013)', () => {
  it('needs no event settings for the API process and applies the ADR defaults', () => {
    expect(loadConfig(base).events).toEqual({
      valkeyUrl: undefined,
      relayDatabaseUrl: undefined,
      relay: {
        batchSize: 200,
        leaseSeconds: 30,
        pollIntervalMs: 500,
        publishTimeoutMs: 5_000,
        maxClaims: 10,
        maxRefundedFailures: 20,
        queueWaitingLimit: 5_000,
        valkeyPolicyCheckIntervalMs: 300_000,
      },
    });
  });

  it('reads Valkey and the relay database from the environment', () => {
    const config = loadConfig({
      ...base,
      VALKEY_URL: 'rediss://localhost:6379',
      EVENTS_RELAY_DATABASE_URL: 'postgres://pm_relay:pw@localhost:5432/pm?sslmode=verify-full',
      EVENTS_RELAY_BATCH_SIZE: '50',
    });

    expect(config.events.valkeyUrl).toBe('rediss://localhost:6379');
    expect(config.events.relayDatabaseUrl).toBe(
      'postgres://pm_relay:pw@localhost:5432/pm?sslmode=verify-full',
    );
    expect(config.events.relay.batchSize).toBe(50);
  });

  it('rejects a Valkey URL that is not redis or rediss', () => {
    expect(problems({ ...base, VALKEY_URL: 'http://localhost:6379' })).toEqual([
      expect.stringContaining('VALKEY_URL'),
    ]);
  });

  it('rejects a lease that leaves no margin over the publish timeout', () => {
    const result = problems({
      ...base,
      EVENTS_RELAY_LEASE_SECONDS: '10',
      EVENTS_RELAY_PUBLISH_TIMEOUT_MS: '6000',
    });

    expect(result).toEqual([expect.stringContaining('EVENTS_RELAY_LEASE_SECONDS')]);
  });

  it('accepts a lease with the 5 second margin and one second to claim in', () => {
    const config = loadConfig({
      ...base,
      EVENTS_RELAY_LEASE_SECONDS: '10',
      EVENTS_RELAY_PUBLISH_TIMEOUT_MS: '4000',
    });

    expect(config.events.relay.leaseSeconds).toBe(10);
  });

  it('rejects a lease one millisecond short of that, naming both settings', () => {
    const [problem, ...others] = problems({
      ...base,
      EVENTS_RELAY_LEASE_SECONDS: '10',
      EVENTS_RELAY_PUBLISH_TIMEOUT_MS: '4001',
    });

    expect(others).toEqual([]);
    expect(problem).toContain('EVENTS_RELAY_LEASE_SECONDS');
    expect(problem).toContain('EVENTS_RELAY_PUBLISH_TIMEOUT_MS');
  });

  it('rejects out-of-range tuning values instead of clamping them', () => {
    expect(problems({ ...base, EVENTS_RELAY_BATCH_SIZE: '0' })).toEqual([
      expect.stringContaining('EVENTS_RELAY_BATCH_SIZE'),
    ]);
    expect(problems({ ...base, EVENTS_RELAY_MAX_REFUNDED_FAILURES: '0' })).toEqual([
      expect.stringContaining('EVENTS_RELAY_MAX_REFUNDED_FAILURES'),
    ]);
    expect(problems({ ...base, EVENTS_RELAY_MAX_CLAIMS: '' })).toEqual([
      expect.stringContaining('EVENTS_RELAY_MAX_CLAIMS'),
    ]);
  });

  it('refuses the login of the relay outside the local profile, whatever it holds', () => {
    const production = {
      ...base,
      NODE_ENV: 'production',
      DEPLOYMENT_PROFILE: 'production',
      ...TEST_SCANNER,
      ...TEST_INSTALLATION,
      ...authTestEnvironment,
      TELEMETRY_MODE: 'off',
      // Dummy values: storage is mandatory in production.
      S3_REGION: 'auto',
      S3_BUCKET: 'pm-files',
      S3_ACCESS_KEY_ID: 'test-key-id',
      S3_SECRET_ACCESS_KEY: 'test-secret-value',
      S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
      S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
    } as const;

    for (const url of [
      'postgres://pm_relay:pm_relay_dev@db:5432/pm?sslmode=verify-full',
      'postgres://pm_migrator:real@db:5432/pm?sslmode=verify-full',
      'postgres://pm_relay:generated@db:5432/pm?sslmode=verify-full',
    ]) {
      expect(problems({ ...production, EVENTS_RELAY_DATABASE_URL: url })).toEqual([
        expect.stringContaining('EVENTS_RELAY_DATABASE_URL: must be unset'),
      ]);
    }
    expect(loadConfig(production).events.relayDatabaseUrl).toBeUndefined();
  });

  it('refuses the login of the worker timer job in the API outside local', () => {
    const production = {
      ...base,
      NODE_ENV: 'production',
      DEPLOYMENT_PROFILE: 'production',
      ...TEST_SCANNER,
      ...TEST_INSTALLATION,
      ...authTestEnvironment,
      TELEMETRY_MODE: 'off',
      S3_REGION: 'auto',
      S3_BUCKET: 'pm-files',
      S3_ACCESS_KEY_ID: 'test-key-id',
      S3_SECRET_ACCESS_KEY: 'test-secret-value',
      S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
      S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
    } as const;
    const url = 'postgres://pm_timer:generated@db:5432/pm?sslmode=verify-full';

    expect(problems({ ...production, WORKFLOW_TIMER_DATABASE_URL: url })).toEqual([
      expect.stringContaining('WORKFLOW_TIMER_DATABASE_URL: must be unset'),
    ]);
  });
});
