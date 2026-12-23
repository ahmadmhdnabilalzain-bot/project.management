import { describe, expect, it } from 'vitest';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { authTestEnvironment } from './auth-test-environment.js';
import { ConfigValidationError } from './config-error.js';
import { loadConfig } from './load-config.js';

/** Fictional values: enough for a production profile to reach its cross-field rules. */
const production = {
  ...authTestEnvironment,
  ...TEST_INSTALLATION,
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  TELEMETRY_MODE: 'off',
  DATABASE_URL: 'postgres://pm_app:pw-fixture@db.example.test:5432/pm?sslmode=verify-full',
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'test-key-id',
  S3_SECRET_ACCESS_KEY: 'test-secret-value',
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
};
const local = {
  ...authTestEnvironment,
  DATABASE_URL: production.DATABASE_URL,
  DEPLOYMENT_PROFILE: 'local',
};

const URL_SETTINGS = [
  'DATABASE_URL',
  'S3_ENDPOINT',
  'VALKEY_URL',
  'EVENTS_RELAY_DATABASE_URL',
  'PUBLIC_ORIGIN',
  'OIDC_ISSUER_URL',
  'SESSION_VALKEY_URL',
  'KEY_STORE_URL',
] as const;

describe.each([
  ['production', production],
  ['local', local],
] as const)('a URL setting that is no URL, in the %s profile', (_profile, environment) => {
  it.each(URL_SETTINGS)('is reported by name: %s', (variable) => {
    const load = () => loadConfig({ ...environment, [variable]: 'not a url' });

    expect(load).toThrow(ConfigValidationError);
    expect(load).toThrow(new RegExp(`- ${variable}:`));
  });
});
