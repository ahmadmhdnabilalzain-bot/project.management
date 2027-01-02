import { describe, expect, it } from 'vitest';
import { ConfigValidationError } from './load-config.js';
import { loadWorkerConfig } from './process-config.js';
import { loadRepublishConfig } from './republish-config.js';
import { TEST_SCANNER, TEST_SCAN_READER } from '../../test/support/scanner-environment.js';

const BASE = {
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  ...TEST_SCANNER,
  TELEMETRY_MODE: 'off',
  CLIENT_NAME: 'test-client',
  APP_VERSION: 'v1.2.3',
  APP_COMMIT: '0123abc',
  VALKEY_URL: 'rediss://valkey:6379',
};
const WORKER = {
  ...BASE,
  DATABASE_URL: 'postgres://pm_app:app-pass@db:5432/pm?sslmode=verify-full',
  WORKFLOW_TIMER_DATABASE_URL: 'postgres://pm_timer:timer-pass@db:5432/pm?sslmode=verify-full',
  AUDIT_VERIFY_DATABASE_URL: 'postgres://pm_auditor:audit-pass@db:5432/pm?sslmode=verify-full',
  EVENTS_VERIFY_PUBLIC_KEYS: 'k1:cHVibGlj',
  // These tests are about the sweep's identity; the document jobs have their own file.
  ...TEST_SCAN_READER,
  MODULES_DISABLED: 'quality,client-decisions,document-control,tendering',
};
const STORAGE = {
  S3_REGION: 'me-central-1',
  S3_BUCKET: 'files',
  S3_ACCESS_KEY_ID: 'sweeper',
  S3_SECRET_ACCESS_KEY: 'sweeper-secret',
};

const load = (env: Record<string, string | undefined>) =>
  loadWorkerConfig(env, { withRelay: false });

const refused = (env: Record<string, string | undefined>): string[] => {
  try {
    load(env);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      return error.issues.map((issue) => issue.variable);
    }
    throw error;
  }
  return [];
};

describe('the storage of the worker', () => {
  it('only counts, deleting nothing, until the operator says otherwise', () => {
    const config = load({ ...WORKER, ...STORAGE });

    expect(config.orphanSweep).toBe('dry-run');
    expect(config.storage).toMatchObject({ bucket: 'files', accessKeyId: 'sweeper' });
    expect(load({ ...WORKER, ...STORAGE, ATTACHMENT_ORPHAN_SWEEP: 'delete' }).orphanSweep).toBe(
      'delete',
    );
  });

  it('is required outside local, with a scanner also while the sweep is off', () => {
    const keys = ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];
    expect(refused(WORKER)).toEqual(keys);
    // The rescan removes infected files with it.
    expect(refused({ ...WORKER, ATTACHMENT_ORPHAN_SWEEP: 'off' })).toEqual(keys);
    const unscanned = { ...WORKER, DEPLOYMENT_PROFILE: 'demo', ATTACHMENT_SCANNER: 'none' };
    expect(load({ ...unscanned, ATTACHMENT_ORPHAN_SWEEP: 'off' }).storage).toBeNull();
    expect(load({ ...WORKER, DEPLOYMENT_PROFILE: 'local', NODE_ENV: 'test' }).storage).toBeNull();
  });

  it('is never half configured', () => {
    // With no scanner and no document jobs, a bucket alone can only be meant for the sweep.
    const env = {
      ...WORKER,
      DEPLOYMENT_PROFILE: 'demo',
      ATTACHMENT_SCANNER: 'none',
      S3_DOCUMENT_ACCESS_KEY_ID: undefined,
      S3_DOCUMENT_SECRET_ACCESS_KEY: undefined,
      ATTACHMENT_ORPHAN_SWEEP: 'off',
    };
    expect(refused(env)).toContain('S3_ACCESS_KEY_ID');
  });

  it.each([
    ['the upload identity', { S3_UPLOAD_ACCESS_KEY_ID: 'upload' }, 'S3_UPLOAD_ACCESS_KEY_ID'],
    [
      'a development secret',
      { S3_SECRET_ACCESS_KEY: 'minio_sweep_dev_password' },
      'S3_SECRET_ACCESS_KEY',
    ],
    ['a secret too short to redact', { S3_SECRET_ACCESS_KEY: 'q79z' }, 'S3_SECRET_ACCESS_KEY'],
    ['an unknown sweep mode', { ATTACHMENT_ORPHAN_SWEEP: 'yes' }, 'ATTACHMENT_ORPHAN_SWEEP'],
  ])('refuses %s', (_what, extra, variable) => {
    expect(refused({ ...WORKER, ...STORAGE, ...extra })).toEqual([variable]);
  });
});

describe('the republish command configuration', () => {
  const env = {
    ...BASE,
    EVENTS_RELAY_DATABASE_URL: 'postgres://pm_relay:relay-pass@db:5432/pm?sslmode=verify-full',
    EVENTS_SIGNING_KEY_ID: 'k1',
    EVENTS_SIGNING_PRIVATE_KEY: 'c2lnbmluZw==',
    DATABASE_URL: 'postgres://pm_app:app-pass@db:5432/pm?sslmode=verify-full',
  };

  it('holds the relay configuration and the login of the audit log', () => {
    expect(loadRepublishConfig(env)).toMatchObject({
      database: { url: env.EVENTS_RELAY_DATABASE_URL },
      auditDatabaseUrl: env.DATABASE_URL,
    });
  });

  it('refuses to run without the login of the audit log', () => {
    expect(() => loadRepublishConfig({ ...env, DATABASE_URL: undefined })).toThrow('DATABASE_URL');
  });
});
