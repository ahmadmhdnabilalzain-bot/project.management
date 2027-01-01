import { describe, expect, it } from 'vitest';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { authTestEnvironment } from './auth-test-environment.js';
import { loadConfig } from './index.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const base = {
  DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
  NODE_ENV: 'test',
  ...TEST_INSTALLATION,
  // The browser-session settings are mandatory outside `local` too (ADR-0011).
  ...authTestEnvironment,
} as const;
const api = {
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'api-key-id',
  S3_SECRET_ACCESS_KEY: 'api-secret-value',
};
const upload = {
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
};

// Names both upload variables, in order. Matches "S3_UPLOAD_ACCESS_KEY_ID: required\n
// S3_UPLOAD_SECRET_ACCESS_KEY: required"; rejects a message naming only one of them.
const BOTH_UPLOAD_VARIABLES = /S3_UPLOAD_ACCESS_KEY_ID[\s\S]*S3_UPLOAD_SECRET_ACCESS_KEY/;
// Matches "S3_UPLOAD_ACCESS_KEY_ID: must differ"; rejects "S3_ACCESS_KEY_ID: must differ".
const MUST_DIFFER = /S3_UPLOAD_[A-Z_]+: must differ/;
// Either API value. Matches "bad api-key-id"; rejects "bad S3_ACCESS_KEY_ID".
const API_VALUES = /api-key-id|api-secret-value/;
// Matches "S3_UPLOAD_SECRET_ACCESS_KEY is wrong"; rejects "S3_SECRET_ACCESS_KEY is wrong".
const UPLOAD_SECRET_VARIABLE = /S3_UPLOAD_SECRET_ACCESS_KEY/;
// Matches "...SECRET_ACCESS_KEY: must not use a local-development default"; rejects "must differ".
const DEV_DEFAULT_REFUSAL = /S3_UPLOAD_SECRET_ACCESS_KEY: must not use a local-development/;
// Matches "S3_SECRET_ACCESS_KEY: must not use a local-development default"; rejects "must differ".
const API_DEV_DEFAULT_REFUSAL = /S3_SECRET_ACCESS_KEY: must not use a local-development/;
// The development value itself. Matches "got minio_upload_dev_password"; rejects "got ***".
const DEV_DEFAULT_VALUE = /minio_upload_dev_password/;

describe('the upload storage identity', () => {
  it('is read separately from the API identity', () => {
    const config = loadConfig({ ...base, ...api, ...upload });

    expect(config.objectStorage).toMatchObject({
      accessKeyId: 'api-key-id',
      secretAccessKey: 'api-secret-value',
      upload: { accessKeyId: 'upload-key-id', secretAccessKey: 'upload-secret-value' },
    });
  });

  it('falls back to the API identity in the local profile only', () => {
    const config = loadConfig({ ...base, ...api });

    expect(config.objectStorage?.upload).toEqual({
      accessKeyId: 'api-key-id',
      secretAccessKey: 'api-secret-value',
    });
  });

  it.each(['demo', 'production'] as const)('is required in the %s profile', (profile) => {
    const attempt = () => loadConfig({ ...base, ...api, DEPLOYMENT_PROFILE: profile });

    expect(attempt).toThrow(BOTH_UPLOAD_VARIABLES);
  });

  it.each<[string, Partial<typeof upload>]>([
    ['key id', { S3_UPLOAD_ACCESS_KEY_ID: api.S3_ACCESS_KEY_ID }],
    ['secret', { S3_UPLOAD_SECRET_ACCESS_KEY: api.S3_SECRET_ACCESS_KEY }],
  ])('may not share its %s with the API identity outside local', (_part, shared) => {
    const attempt = () =>
      loadConfig({ ...base, ...api, ...upload, ...shared, DEPLOYMENT_PROFILE: 'demo' });

    expect(attempt).toThrow(MUST_DIFFER);
    expect(attempt).not.toThrow(API_VALUES);
  });

  it('refuses half a pair in every profile', () => {
    const attempt = () => loadConfig({ ...base, ...api, S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id' });

    expect(attempt).toThrow(UPLOAD_SECRET_VARIABLE);
  });

  it('refuses the local-development API secret outside local', () => {
    const attempt = () =>
      loadConfig({
        ...base,
        ...api,
        ...upload,
        S3_SECRET_ACCESS_KEY: 'minio_api_dev_password',
        DEPLOYMENT_PROFILE: 'demo',
      });

    expect(attempt).toThrow(API_DEV_DEFAULT_REFUSAL);
  });

  it('refuses the local-development upload secret outside local, without echoing it', () => {
    const attempt = () =>
      loadConfig({
        ...base,
        ...api,
        ...upload,
        S3_UPLOAD_SECRET_ACCESS_KEY: 'minio_upload_dev_password',
        DEPLOYMENT_PROFILE: 'demo',
      });

    expect(attempt).toThrow(DEV_DEFAULT_REFUSAL);
    expect(attempt).not.toThrow(DEV_DEFAULT_VALUE);
  });
});

describe('a provider that cannot restrict the upload identity', () => {
  const production = {
    ...base,
    ...api,
    ...upload,
    DEPLOYMENT_PROFILE: 'production',
    ...TEST_SCANNER,
    TELEMETRY_MODE: 'off',
    S3_ENDPOINT: 'https://account.eu.r2.cloudflarestorage.com',
  };

  it('is refused in the production profile', () => {
    expect(() => loadConfig(production)).toThrow(/S3_ACCEPT_UNRESTRICTED_UPLOAD_IDENTITY/);
  });

  it('is accepted when the setting says so', () => {
    const accepted = { ...production, S3_ACCEPT_UNRESTRICTED_UPLOAD_IDENTITY: 'true' };

    expect(() => loadConfig(accepted)).not.toThrow();
  });

  it('is accepted in the demo profile, which holds synthetic data only', () => {
    expect(() => loadConfig({ ...production, DEPLOYMENT_PROFILE: 'demo' })).not.toThrow();
  });

  it('does not stop production on a provider that can restrict', () => {
    const minio = { ...production, S3_ENDPOINT: 'https://storage.client.example' };

    expect(() => loadConfig(minio)).not.toThrow();
  });
});
