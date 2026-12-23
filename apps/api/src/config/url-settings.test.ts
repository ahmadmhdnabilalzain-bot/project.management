import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { authTestEnvironment } from './auth-test-environment.js';
import { ConfigValidationError } from './config-error.js';
import { loadConfig } from './load-config.js';
import { loadRelayConfig, loadSweeperConfig, loadWorkerConfig } from './process-config.js';
import { loadProvisioningConfig } from './provisioning-config.js';
import { loadRepublishConfig } from './republish-config.js';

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

/** What a value must never be found in: it may hold a password. */
const MARKER = 'private-marker';
const UNREADABLE = [`not a url ${MARKER}`, `rediss://[${MARKER}`, `postgres://[${MARKER}`];

const worker = (environment: Record<string, string | undefined>) =>
  loadWorkerConfig(environment, { withRelay: false });
/** The republish command reads the relay's settings first, so they have to hold. */
const republish = (environment: Record<string, string | undefined>) =>
  loadRepublishConfig({
    VALKEY_URL: 'rediss://:valkey-fixture-password@localhost:6379',
    EVENTS_RELAY_DATABASE_URL:
      'postgres://pm_relay:relay-fixture-password@localhost:5432/pm?sslmode=verify-full',
    EVENTS_SIGNING_KEY_ID: 'k1',
    EVENTS_SIGNING_PRIVATE_KEY: 'c2lnbmluZw==',
    ...environment,
  });

const LOADERS = [
  ['api', loadConfig, ['DATABASE_URL', 'VALKEY_URL', 'S3_ENDPOINT', 'OTEL_EXPORTER_OTLP_ENDPOINT']],
  ['relay', loadRelayConfig, ['VALKEY_URL', 'EVENTS_RELAY_DATABASE_URL']],
  ['worker', worker, ['VALKEY_URL', 'DATABASE_URL', 'WORKFLOW_TIMER_DATABASE_URL', 'S3_ENDPOINT']],
  ['sweeper', loadSweeperConfig, ['ATTACHMENT_SWEEPER_DATABASE_URL']],
  ['republish', republish, ['DATABASE_URL', 'VALKEY_URL', 'EVENTS_RELAY_DATABASE_URL']],
  ['first administrator', loadProvisioningConfig, ['DATABASE_MIGRATION_URL', 'PUBLIC_ORIGIN']],
] as const;

describe.each(LOADERS)('a bad URL setting of the %s', (_name, load, variables) => {
  it.each(
    ['production', 'demo', 'local'].flatMap((profile) =>
      variables.flatMap((variable) => UNREADABLE.map((value) => ({ profile, variable, value }))),
    ),
  )('is reported by its variable name: $variable in $profile, $value', (setting) => {
    let thrown: unknown;
    try {
      load({
        ...production,
        DEPLOYMENT_PROFILE: setting.profile,
        NODE_ENV: setting.profile === 'local' ? 'test' : 'production',
        [setting.variable]: setting.value,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ConfigValidationError);
    expect((thrown as ConfigValidationError).message).toContain(`- ${setting.variable}:`);
    expect(inspect(thrown)).not.toContain(MARKER);
  });
});
