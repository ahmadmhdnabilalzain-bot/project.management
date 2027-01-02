import { describe, expect, it } from 'vitest';
import { ConfigValidationError } from './load-config.js';
import { loadWorkerConfig } from './process-config.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const WORKER = {
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  // These tests are about the document jobs; the virus scan has its own below.
  ...TEST_SCANNER,
  TELEMETRY_MODE: 'off',
  CLIENT_NAME: 'test-client',
  APP_VERSION: 'v1.2.3',
  APP_COMMIT: '0123abc',
  VALKEY_URL: 'rediss://valkey:6379',
  DATABASE_URL: 'postgres://pm_app:app-pass@db:5432/pm?sslmode=verify-full',
  AUDIT_VERIFY_DATABASE_URL: 'postgres://pm_auditor:audit-pass@db:5432/pm?sslmode=verify-full',
  EVENTS_VERIFY_PUBLIC_KEYS: 'k1:cHVibGlj',
  ATTACHMENT_ORPHAN_SWEEP: 'off',
  WORKFLOW_TIMERS: 'off',
  RENDERER_URL: 'http://renderer:3000',
  RENDERER_USERNAME: 'worker',
  RENDERER_PASSWORD: 'renderer-password',
};
const BUCKET = { S3_REGION: 'me-central-1', S3_BUCKET: 'files' };
const DOCUMENT = {
  S3_DOCUMENT_ACCESS_KEY_ID: 'documents',
  S3_DOCUMENT_SECRET_ACCESS_KEY: 'documents-secret-value',
};
const SWEEP = { S3_ACCESS_KEY_ID: 'sweeper', S3_SECRET_ACCESS_KEY: 'sweeper-secret-value' };
/** No scanner, as only a demo may run: then nothing but the document jobs reads files. */
const UNSCANNED = { ...WORKER, DEPLOYMENT_PROFILE: 'demo', ATTACHMENT_SCANNER: 'none' };

const load = (env: Record<string, string | undefined>) =>
  loadWorkerConfig(env, { withRelay: false });

const refused = (env: Record<string, string | undefined>): string[] => {
  try {
    load(env);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      return error.issues.map((issue) => issue.variable).sort();
    }
    throw error;
  }
  return [];
};

describe('the storage identity of the document jobs', () => {
  it('refuses an upload limit above what the virus scanner takes', () => {
    const env = {
      ...WORKER,
      ...BUCKET,
      ...DOCUMENT,
      ...SWEEP,
      ATTACHMENT_MAX_SIZE_BYTES: '2000000000',
      CLAMAV_MAX_SCAN_BYTES: '1000000000',
    };

    expect(refused(env)).toEqual(['ATTACHMENT_MAX_SIZE_BYTES']);
  });

  it('is its own, and needs none of the orphan sweep', () => {
    const config = load({ ...UNSCANNED, ...BUCKET, ...DOCUMENT });

    expect(config.documentStorage).toMatchObject({
      bucket: 'files',
      accessKeyId: 'documents',
    });
    expect(config.storage).toBeNull();
  });

  it('stands beside the one of the sweep', () => {
    const config = load({
      ...WORKER,
      ATTACHMENT_ORPHAN_SWEEP: 'dry-run',
      ...BUCKET,
      ...DOCUMENT,
      ...SWEEP,
    });

    expect(config.documentStorage?.accessKeyId).toBe('documents');
    expect(config.storage?.accessKeyId).toBe('sweeper');
  });

  it('is required outside local use', () => {
    expect(refused({ ...UNSCANNED, ...BUCKET })).toEqual([
      'S3_DOCUMENT_ACCESS_KEY_ID',
      'S3_DOCUMENT_SECRET_ACCESS_KEY',
    ]);
    expect(refused({ ...UNSCANNED, ...DOCUMENT })).toEqual(['S3_BUCKET', 'S3_REGION']);
  });

  it('is asked for while the module is off, because the virus scan reads with it', () => {
    const off = {
      ...WORKER,
      ...BUCKET,
      ...SWEEP,
      MODULES_DISABLED: 'quality,client-decisions,document-control,tendering',
    };

    expect(refused(off)).toContain('S3_DOCUMENT_ACCESS_KEY_ID');
  });

  it('is not asked for while the module is off and there is no scanner', () => {
    const config = load({
      ...UNSCANNED,
      MODULES_DISABLED: 'quality,client-decisions,document-control,tendering',
    });

    expect(config.documentStorage).toBeNull();
  });

  it('may be left out locally, and then the worker has none', () => {
    const local = {
      ...WORKER,
      NODE_ENV: 'development',
      DEPLOYMENT_PROFILE: 'local',
    };

    expect(load(local).documentStorage).toBeNull();
    expect(refused({ ...local, ...BUCKET, S3_DOCUMENT_ACCESS_KEY_ID: 'documents' })).toEqual([
      'S3_DOCUMENT_SECRET_ACCESS_KEY',
    ]);
  });

  it('is never the identity of the sweep', () => {
    expect(
      refused({
        ...WORKER,
        ...BUCKET,
        ...SWEEP,
        S3_DOCUMENT_ACCESS_KEY_ID: SWEEP.S3_ACCESS_KEY_ID,
        S3_DOCUMENT_SECRET_ACCESS_KEY: SWEEP.S3_SECRET_ACCESS_KEY,
      }),
    ).toEqual(['S3_DOCUMENT_ACCESS_KEY_ID', 'S3_DOCUMENT_SECRET_ACCESS_KEY']);
  });

  it('refuses a development secret outside local use', () => {
    const env = {
      ...UNSCANNED,
      ...BUCKET,
      ...DOCUMENT,
      S3_DOCUMENT_SECRET_ACCESS_KEY: 'minio_document_dev_password',
    };

    expect(refused(env)).toEqual(['S3_DOCUMENT_SECRET_ACCESS_KEY']);
  });
});
