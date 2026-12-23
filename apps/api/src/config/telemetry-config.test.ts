import { describe, expect, it } from 'vitest';
import { authTestEnvironment } from './auth-test-environment.js';
import { ConfigValidationError, loadConfig } from './load-config.js';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const storage = {
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'test-key-id',
  S3_SECRET_ACCESS_KEY: 'test-secret-value',
  // The browser-session settings are mandatory outside `local` too (ADR-0011).
  ...authTestEnvironment,
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
} as const;

const base = {
  DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
} as const;
const local = { ...base, DEPLOYMENT_PROFILE: 'local' } as const;
const demo = { ...base, ...storage, DEPLOYMENT_PROFILE: 'demo' } as const;
const production = {
  DATABASE_URL: 'postgres://pm_app:S3cure-pw@db.internal:5432/pm?sslmode=verify-full',
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  ...TEST_SCANNER,
  ...TEST_INSTALLATION,
  ...storage,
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
  return [];
}

describe('telemetry configuration (ADR-0018 O3)', () => {
  it('is off in local and demo when nothing is set', () => {
    expect(loadConfig(local).telemetry.mode).toBe('off');
    expect(loadConfig(demo).telemetry.mode).toBe('off');
  });

  it('turns on in demo only when the endpoint is set', () => {
    const config = loadConfig({
      ...demo,
      OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.example.test',
    });
    expect(config.telemetry.mode).toBe('otlp');
  });

  it('keeps an explicit off in demo even with an endpoint', () => {
    const config = loadConfig({
      ...demo,
      TELEMETRY_MODE: 'off',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.example.test',
    });
    expect(config.telemetry.mode).toBe('off');
  });

  it('has no default in production: startup fails naming TELEMETRY_MODE', () => {
    const found = problems(production);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^TELEMETRY_MODE: must be set explicitly/);
  });

  it('accepts an explicit off in production', () => {
    const config = loadConfig({ ...production, TELEMETRY_MODE: 'off' });
    expect(config.telemetry).toMatchObject({ mode: 'off', traceSampleRatio: 0.1 });
  });

  it('refuses console mode in production but allows it elsewhere', () => {
    expect(problems({ ...production, TELEMETRY_MODE: 'console' })).toEqual([
      'TELEMETRY_MODE: must be otlp or off in the production profile (console is for debugging only)',
    ]);
    expect(problems({ ...local, TELEMETRY_MODE: 'console' })).toEqual([]);
    expect(problems({ ...demo, TELEMETRY_MODE: 'console' })).toEqual([]);
  });

  it('requires an endpoint when the mode is otlp', () => {
    expect(problems({ ...local, TELEMETRY_MODE: 'otlp' })).toEqual([
      'OTEL_EXPORTER_OTLP_ENDPOINT: is required when TELEMETRY_MODE is otlp',
    ]);
  });

  it('requires https in production, except for a localhost sidecar', () => {
    const otlp = { ...production, TELEMETRY_MODE: 'otlp' } as const;
    expect(
      problems({ ...otlp, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.internal:4318' }),
    ).toEqual([
      'OTEL_EXPORTER_OTLP_ENDPOINT: must use https in the production profile unless the host is localhost (a sidecar)',
    ]);
    expect(
      problems({ ...otlp, OTEL_EXPORTER_OTLP_ENDPOINT: 'https://collector.internal' }),
    ).toEqual([]);
    expect(problems({ ...otlp, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318' })).toEqual([]);
  });

  it('names an unreadable endpoint in production and never shows its value', () => {
    const found = problems({
      ...production,
      TELEMETRY_MODE: 'otlp',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'unreadable-endpoint-value',
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^OTEL_EXPORTER_OTLP_ENDPOINT: /);
    expect(found.join()).not.toContain('unreadable-endpoint-value');
  });

  it('applies the documented defaults and bounds', () => {
    const defaults = loadConfig(local).telemetry;
    expect(defaults).toMatchObject({
      protocol: 'http/protobuf',
      traceSampleRatio: 1,
      metricIntervalMs: 30_000,
      headers: {},
    });
    expect(problems({ ...local, TELEMETRY_TRACE_SAMPLE_RATIO: '1.5' })).toHaveLength(1);
    expect(problems({ ...local, TELEMETRY_TRACE_SAMPLE_RATIO: 'abc' })).toHaveLength(1);
    expect(problems({ ...local, TELEMETRY_METRIC_INTERVAL_MS: '100' })).toHaveLength(1);
    expect(problems({ ...local, OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc' })).toHaveLength(1);
    expect(problems({ ...local, TELEMETRY_MODE: 'verbose' })).toHaveLength(1);
    expect(
      loadConfig({ ...local, TELEMETRY_TRACE_SAMPLE_RATIO: '0' }).telemetry.traceSampleRatio,
    ).toBe(0);
  });

  it('parses the OTLP headers and never echoes a bad value', () => {
    const ok = loadConfig({
      ...local,
      OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer abc, x-team=7',
    });
    expect(ok.telemetry.headers).toEqual({ authorization: 'Bearer abc', 'x-team': '7' });
    const found = problems({
      ...local,
      OTEL_EXPORTER_OTLP_HEADERS: 'top-secret-value-without-equals',
    });
    expect(found).toHaveLength(1);
    expect(found.join()).not.toContain('top-secret-value');
  });

  it('treats blank values as unset', () => {
    const config = loadConfig({
      ...local,
      TELEMETRY_MODE: '',
      OTEL_EXPORTER_OTLP_ENDPOINT: '',
      OTEL_EXPORTER_OTLP_HEADERS: '',
      TELEMETRY_TRACE_SAMPLE_RATIO: '',
    });
    expect(config.telemetry).toMatchObject({ mode: 'off', traceSampleRatio: 1, headers: {} });
  });

  it('ignores a stray OTEL_SERVICE_NAME', () => {
    expect(loadConfig({ ...local, OTEL_SERVICE_NAME: 'evil' }).serviceName).toBe('api');
  });
});
