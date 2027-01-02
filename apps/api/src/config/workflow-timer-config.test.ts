import { describe, expect, it } from 'vitest';
import {
  registerSensitiveEnvironment,
  removeRegisteredValues,
} from '../platform/redaction/registered-values.js';
import { ConfigValidationError } from './load-config.js';
import { loadRelayConfig, loadWorkerConfig } from './process-config.js';
import { TEST_SCANNER, TEST_SCAN_STORAGE } from '../../test/support/scanner-environment.js';

const BASE = {
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  ...TEST_SCANNER,
  TELEMETRY_MODE: 'off',
  CLIENT_NAME: 'test-client',
  APP_VERSION: 'v1.2.3',
  APP_COMMIT: '0123abc',
  VALKEY_URL: 'rediss://:valkey-pass@valkey:6379',
};
const TIMER_URL = 'postgres://pm_timer:timer-pass@db:5432/pm?sslmode=verify-full';
const WORKER = {
  ...BASE,
  DATABASE_URL: 'postgres://pm_app:app-pass@db:5432/pm?sslmode=verify-full',
  AUDIT_VERIFY_DATABASE_URL: 'postgres://pm_auditor:audit-pass@db:5432/pm?sslmode=verify-full',
  EVENTS_VERIFY_PUBLIC_KEYS: 'k1:cHVibGlj',
  ATTACHMENT_ORPHAN_SWEEP: 'off',
  ...TEST_SCAN_STORAGE,
  MODULES_DISABLED: 'quality,client-decisions,document-control,tendering',
};

const load = (env: Record<string, string | undefined>) =>
  loadWorkerConfig(env, { withRelay: false });

const refused = (start: () => unknown): string[] => {
  try {
    start();
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      return error.issues.map((issue) => `${issue.variable}: ${issue.problem}`);
    }
    throw error;
  }
  return [];
};

describe('the workflow timers of the worker', () => {
  it('are on, and need their own login outside local', () => {
    expect(load({ ...WORKER, WORKFLOW_TIMER_DATABASE_URL: TIMER_URL }).workflowTimers).toEqual({
      mode: 'on',
      databaseUrl: TIMER_URL,
    });
    for (const missing of [undefined, '  ']) {
      expect(refused(() => load({ ...WORKER, WORKFLOW_TIMER_DATABASE_URL: missing }))).toEqual([
        'WORKFLOW_TIMER_DATABASE_URL: is required by the workflow timers (or set WORKFLOW_TIMERS=off)',
      ]);
    }
  });

  it('can be switched off, and then no login is used even when one is set', () => {
    for (const url of [undefined, TIMER_URL]) {
      const env = { ...WORKER, WORKFLOW_TIMERS: 'off', WORKFLOW_TIMER_DATABASE_URL: url };
      expect(load(env).workflowTimers).toEqual({ mode: 'off', databaseUrl: null });
    }
  });

  it('may be left without a login in local', () => {
    const local = { ...WORKER, NODE_ENV: 'test', DEPLOYMENT_PROFILE: 'local' };
    expect(load(local).workflowTimers).toEqual({ mode: 'on', databaseUrl: null });
  });

  it('checks the login as it checks every other one', () => {
    const weak = 'postgres://pm_timer:pm_timer_dev@db:5432/pm?sslmode=verify-full';
    expect(refused(() => load({ ...WORKER, WORKFLOW_TIMER_DATABASE_URL: weak }))).not.toEqual([]);
  });

  it('keeps the login out of the relay', () => {
    const relay = {
      ...BASE,
      EVENTS_RELAY_DATABASE_URL: 'postgres://pm_relay:relay-pass@db:5432/pm?sslmode=verify-full',
      EVENTS_SIGNING_KEY_ID: 'k1',
      EVENTS_SIGNING_PRIVATE_KEY: 'cHJpdmF0ZQ==',
    };
    expect(
      refused(() => loadRelayConfig({ ...relay, WORKFLOW_TIMER_DATABASE_URL: TIMER_URL })),
    ).toEqual([
      'WORKFLOW_TIMER_DATABASE_URL: is a login this process must not have; remove it from its environment',
    ]);
  });

  it('never lets the password of the login into a log line', () => {
    registerSensitiveEnvironment({ WORKFLOW_TIMER_DATABASE_URL: TIMER_URL });
    expect(removeRegisteredValues('refused: timer-pass', '***')).toBe('refused: ***');
  });
});

describe('the instant before which no deemed outcome is granted', () => {
  const timers = (value: string | undefined) =>
    load({
      ...WORKER,
      WORKFLOW_TIMER_DATABASE_URL: TIMER_URL,
      WORKFLOW_DEEMED_WITHHOLD_BEFORE: value,
    }).workflowTimers.deemedWithheldBefore;
  const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

  it('is optional, and read with its offset', () => {
    expect(timers(undefined)).toBeUndefined();
    expect(timers('  ')).toBeUndefined();
    expect(timers('2026-03-01T12:30:00+04:00')).toEqual(new Date('2026-03-01T08:30:00.000Z'));
    expect(timers('2026-03-01T08:30:00Z')).toEqual(new Date('2026-03-01T08:30:00.000Z'));
  });

  it.each(['yesterday', '2026-03-01', '2026-03-01T08:30:00', '2026-13-01T08:30:00Z'])(
    'refuses %s',
    (value) => {
      expect(refused(() => timers(value))).toEqual([
        'WORKFLOW_DEEMED_WITHHOLD_BEFORE: must be an ISO 8601 time with its offset',
      ]);
    },
  );

  it('may be planned up to a day ahead, and no further: a wrong year would withhold for good', () => {
    expect(timers(inHours(23))).toBeInstanceOf(Date);
    expect(refused(() => timers(inHours(25)))).toEqual([
      'WORKFLOW_DEEMED_WITHHOLD_BEFORE: must not be more than 24 hours ahead',
    ]);
  });
});
