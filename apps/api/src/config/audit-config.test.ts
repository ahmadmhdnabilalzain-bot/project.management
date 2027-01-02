import { describe, expect, it } from 'vitest';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';
import {
  registerSensitiveEnvironment,
  removeRegisteredValues,
} from '../platform/redaction/registered-values.js';
import { loadConfig } from './index.js';
import { authTestEnvironment } from './auth-test-environment.js';
import { ConfigValidationError } from './load-config.js';
import { loadAuditVerifyConfig, loadRelayConfig, loadWorkerConfig } from './process-config.js';

const AUDIT_URL = 'postgres://pm_auditor:audit-pass@db:5432/pm?sslmode=verify-full';
const BASE = {
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  TELEMETRY_MODE: 'off',
  CLIENT_NAME: 'test-client',
  APP_VERSION: 'v1.2.3',
  APP_COMMIT: '0123abc',
  VALKEY_URL: 'rediss://:valkey-pass@valkey:6379',
};
/** What the virus scan reads and removes files with: production always scans. */
const FILES = {
  S3_REGION: 'me-central-1',
  S3_BUCKET: 'files',
  S3_ACCESS_KEY_ID: 'sweep-key',
  S3_SECRET_ACCESS_KEY: 'sweep-storage-value',
  S3_DOCUMENT_ACCESS_KEY_ID: 'document-key',
  S3_DOCUMENT_SECRET_ACCESS_KEY: 'document-storage-value',
};
const WORKER = {
  ...BASE,
  ...TEST_SCANNER,
  ...FILES,
  DATABASE_URL: 'postgres://pm_app:app-pass@db:5432/pm?sslmode=verify-full',
  AUDIT_VERIFY_DATABASE_URL: AUDIT_URL,
  EVENTS_VERIFY_PUBLIC_KEYS: 'k1:cHVibGlj',
  ATTACHMENT_ORPHAN_SWEEP: 'off',
  WORKFLOW_TIMERS: 'off',
  MODULES_DISABLED: 'quality,client-decisions,document-control,tendering',
};
/** No scan and no document jobs, as only a demo may run: nothing needs the file bucket. */
const WITHOUT_FILES = {
  ...WORKER,
  ...Object.fromEntries(Object.keys(FILES).map((name) => [name, undefined])),
  DEPLOYMENT_PROFILE: 'demo',
  ATTACHMENT_SCANNER: 'none',
};
const ANCHORS = {
  S3_REGION: 'me-central-1',
  AUDIT_ANCHOR_S3_BUCKET: 'anchors',
  AUDIT_ANCHOR_S3_ACCESS_KEY_ID: 'anchor-key',
  AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY: 'anchor-storage-value',
};

const load = (env: Record<string, string | undefined>) =>
  loadWorkerConfig(env, { withRelay: false });

const refused = (start: () => unknown): string[] => {
  try {
    start();
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      expect(error.message).not.toContain('audit-pass');
      expect(error.message).not.toContain('anchor-storage-value');
      return error.issues.map((issue) => issue.variable);
    }
    throw error;
  }
  return [];
};

describe('the audit verification settings of the worker', () => {
  it('needs the audit login outside the local profile', () => {
    expect(refused(() => load({ ...WORKER, AUDIT_VERIFY_DATABASE_URL: '' }))).toEqual([
      'AUDIT_VERIFY_DATABASE_URL',
    ]);
    expect(load(WORKER).auditDatabaseUrl).toBe(AUDIT_URL);
  });

  it('starts without an anchor bucket, in production too', () => {
    expect(load(WORKER).anchorStorage).toBeNull();
  });

  it.each([
    ['beside the virus scan', WORKER],
    ['beside switched-off storage jobs', WITHOUT_FILES],
  ])('reads the anchor bucket and its own identity, %s', (_case, env) => {
    expect(load({ ...env, ...ANCHORS }).anchorStorage).toMatchObject({
      bucket: 'anchors',
      region: 'me-central-1',
      accessKeyId: 'anchor-key',
    });
  });

  it.each(Object.keys(ANCHORS))('refuses an anchor bucket without %s', (variable) => {
    const found = refused(() => load({ ...WORKER, ...ANCHORS, [variable]: undefined }));

    expect(found).toContain(variable);
  });

  it.each([
    ['AUDIT_ANCHOR_S3_BUCKET', { S3_BUCKET: 'anchors' }],
    ['AUDIT_ANCHOR_S3_ACCESS_KEY_ID', { S3_ACCESS_KEY_ID: 'anchor-key' }],
    ['AUDIT_ANCHOR_S3_ACCESS_KEY_ID', { S3_DOCUMENT_ACCESS_KEY_ID: 'anchor-key' }],
    [
      'AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY',
      { AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY: 'minio_anchor_dev_password' },
    ],
    ['AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY', { AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY: 'short' }],
  ])('refuses %s when it is shared or weak', (variable, extra) => {
    expect(refused(() => load({ ...WORKER, ...ANCHORS, ...extra }))).toEqual([variable]);
  });

  it('keeps the audit login away from the relay and the API', () => {
    const relay = {
      ...BASE,
      EVENTS_RELAY_DATABASE_URL: 'postgres://pm_relay:relay-pass@db:5432/pm?sslmode=verify-full',
      EVENTS_SIGNING_KEY_ID: 'k1',
      EVENTS_SIGNING_PRIVATE_KEY: 'a2V5',
      AUDIT_VERIFY_DATABASE_URL: AUDIT_URL,
    };
    expect(refused(() => loadRelayConfig(relay))).toEqual(['AUDIT_VERIFY_DATABASE_URL']);
    expect(
      refused(() =>
        loadConfig({
          ...authTestEnvironment,
          NODE_ENV: 'test',
          DEPLOYMENT_PROFILE: 'demo',
          DATABASE_URL: 'postgres://pm_app:app-pass@db:5432/pm?sslmode=verify-full',
          S3_REGION: 'auto',
          S3_BUCKET: 'pm-files',
          S3_ACCESS_KEY_ID: 'test-key-id',
          S3_SECRET_ACCESS_KEY: 'test-storage-value',
          S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
          S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-storage-value',
          AUDIT_VERIFY_DATABASE_URL: AUDIT_URL,
        }),
      ),
    ).toContain('AUDIT_VERIFY_DATABASE_URL');
  });

  it('gives the manual command the audit login and the bucket, and nothing else is asked', () => {
    const config = loadAuditVerifyConfig({
      NODE_ENV: 'production',
      DEPLOYMENT_PROFILE: 'production',
      AUDIT_VERIFY_DATABASE_URL: AUDIT_URL,
      ...ANCHORS,
    });

    expect(config.database.url).toBe(AUDIT_URL);
    expect(config.anchorStorage?.bucket).toBe('anchors');
    expect(refused(() => loadAuditVerifyConfig({ DEPLOYMENT_PROFILE: 'local' }))).toEqual([
      'AUDIT_VERIFY_DATABASE_URL',
    ]);
  });

  it('hides the audit login and the anchor identity in every log line', () => {
    registerSensitiveEnvironment({ ...ANCHORS, AUDIT_VERIFY_DATABASE_URL: AUDIT_URL });

    expect(removeRegisteredValues('audit-pass and anchor-storage-value', '***')).not.toMatch(
      /audit-pass|anchor-storage-value/,
    );
  });
});
