import { describe, expect, it } from 'vitest';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { authTestEnvironment } from './auth-test-environment.js';
import { ConfigValidationError, loadConfig } from './load-config.js';
import { loadRelayConfig, loadSweeperConfig, loadWorkerConfig } from './process-config.js';
import { loadRepublishConfig } from './republish-config.js';
import { TEST_SCANNER, TEST_SCAN_STORAGE } from '../../test/support/scanner-environment.js';

type Environment = Record<string, string | undefined>;

const PASSWORD = 'fixture-password';
const database = (role: string, query = 'sslmode=verify-full'): string =>
  `postgres://${role}:${PASSWORD}@db.internal:5432/pm?${query}`;
const VALKEY = `rediss://:${PASSWORD}@valkey.internal:6379`;

const shared = {
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  ...TEST_SCANNER,
  ...TEST_INSTALLATION,
  TELEMETRY_MODE: 'off',
} as const;

const API: Environment = {
  ...shared,
  ...authTestEnvironment,
  DATABASE_URL: database('pm_app'),
  VALKEY_URL: VALKEY,
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'test-key-id',
  S3_SECRET_ACCESS_KEY: 'test-secret-value',
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
};

const RELAY: Environment = {
  ...shared,
  VALKEY_URL: VALKEY,
  EVENTS_RELAY_DATABASE_URL: database('pm_relay'),
  EVENTS_SIGNING_KEY_ID: 'k1',
  EVENTS_SIGNING_PRIVATE_KEY: 'not-read-here',
};

const WORKER: Environment = {
  ...shared,
  VALKEY_URL: VALKEY,
  DATABASE_URL: database('pm_app'),
  WORKFLOW_TIMER_DATABASE_URL: database('pm_timer'),
  AUDIT_VERIFY_DATABASE_URL: database('pm_auditor'),
  EVENTS_VERIFY_PUBLIC_KEYS: 'k1:not-read-here',
  ATTACHMENT_ORPHAN_SWEEP: 'off',
  ...TEST_SCAN_STORAGE,
  MODULES_DISABLED: 'quality,client-decisions,document-control,tendering',
};

const SWEEPER: Environment = {
  ...shared,
  ATTACHMENT_SWEEPER_DATABASE_URL: database('pm_attachment_sweeper'),
};

const REPUBLISH: Environment = { ...RELAY, DATABASE_URL: database('pm_app') };

const loaders = {
  api: (env: Environment) => loadConfig(env),
  relay: (env: Environment) => loadRelayConfig(env),
  worker: (env: Environment) => loadWorkerConfig(env, { withRelay: false }),
  sweeper: (env: Environment) => loadSweeperConfig(env),
  republish: (env: Environment) => loadRepublishConfig(env),
};

function refusals(load: () => unknown) {
  try {
    load();
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      expect(error.message).not.toContain(PASSWORD);
      expect(error.message).not.toContain('.internal');
      return error.issues.map((issue) => issue.variable);
    }
    throw error;
  }
  return [];
}

/** Every URL each process is given, and the setting that lets it be in clear text. */
const SERVERS = [
  ['api', API, 'DATABASE_URL', 'DATABASE_ALLOW_PLAINTEXT'],
  ['api', API, 'VALKEY_URL', 'VALKEY_ALLOW_PLAINTEXT'],
  ['api', API, 'SESSION_VALKEY_URL', 'SESSION_VALKEY_ALLOW_PLAINTEXT'],
  ['relay', RELAY, 'EVENTS_RELAY_DATABASE_URL', 'DATABASE_ALLOW_PLAINTEXT'],
  ['relay', RELAY, 'VALKEY_URL', 'VALKEY_ALLOW_PLAINTEXT'],
  ['worker', WORKER, 'DATABASE_URL', 'DATABASE_ALLOW_PLAINTEXT'],
  ['worker', WORKER, 'WORKFLOW_TIMER_DATABASE_URL', 'DATABASE_ALLOW_PLAINTEXT'],
  ['worker', WORKER, 'AUDIT_VERIFY_DATABASE_URL', 'DATABASE_ALLOW_PLAINTEXT'],
  ['worker', WORKER, 'VALKEY_URL', 'VALKEY_ALLOW_PLAINTEXT'],
  ['sweeper', SWEEPER, 'ATTACHMENT_SWEEPER_DATABASE_URL', 'DATABASE_ALLOW_PLAINTEXT'],
  ['republish', REPUBLISH, 'DATABASE_URL', 'DATABASE_ALLOW_PLAINTEXT'],
] as const;

const withoutTls = (url: string): string =>
  url.replace('rediss://', 'redis://').replace('?sslmode=verify-full', '');

describe('verified TLS in the production profile', () => {
  it.each(Object.entries({ api: API, relay: RELAY, worker: WORKER, sweeper: SWEEPER }))(
    'accepts the %s with TLS everywhere',
    (process, env) => {
      expect(refusals(() => loaders[process as keyof typeof loaders](env))).toEqual([]);
    },
  );

  it.each(SERVERS)('refuses the %s a %s in clear text', (process, env, variable, optOut) => {
    const plain = { ...env, [variable]: withoutTls(env[variable] ?? '') };

    expect(refusals(() => loaders[process](plain))).toEqual([variable]);
    expect(refusals(() => loaders[process]({ ...plain, [optOut]: 'true' }))).toEqual([]);
  });

  it.each([
    'sslmode=require',
    'sslmode=verify-ca',
    'sslmode=prefer',
    'sslmode=no-verify',
    'sslmode=disable',
    'ssl=true',
    'sslmode=verify-full&sslmode=disable',
    'SSLMODE=verify-full',
  ])('refuses a database URL with %s', (query) => {
    const env = { ...API, DATABASE_URL: database('pm_app', query) };

    expect(refusals(() => loadConfig(env))).toEqual(['DATABASE_URL']);
  });

  it.each([`REDISS://:${PASSWORD}@valkey.internal`, `${VALKEY}?tls=`])(
    'refuses a Valkey URL that would not give TLS (%#)',
    (url) => {
      expect(refusals(() => loadConfig({ ...API, VALKEY_URL: url }))).toEqual(['VALKEY_URL']);
    },
  );

  it('names the setting and the opt-out', () => {
    const env = { ...API, DATABASE_URL: withoutTls(database('pm_app')) };

    expect(() => loadConfig(env)).toThrow(
      /DATABASE_URL: .*sslmode=verify-full.*DATABASE_ALLOW_PLAINTEXT=true/,
    );
  });

  it('keeps each opt-out to its own server', () => {
    const env = {
      ...API,
      VALKEY_URL: withoutTls(VALKEY),
      SESSION_VALKEY_ALLOW_PLAINTEXT: 'true',
      DATABASE_ALLOW_PLAINTEXT: 'true',
    };

    expect(refusals(() => loadConfig(env))).toEqual(['VALKEY_URL']);
  });

  it('refuses an opt-out that is not true or false', () => {
    const env = { ...API, DATABASE_ALLOW_PLAINTEXT: 'yes' };

    expect(refusals(() => loadConfig(env))).toEqual(['DATABASE_ALLOW_PLAINTEXT']);
  });

  it.each(Object.entries({ api: API, relay: RELAY, worker: WORKER, sweeper: SWEEPER }))(
    'refuses the %s with certificate checking switched off',
    (process, env) => {
      const unchecked = { ...env, NODE_TLS_REJECT_UNAUTHORIZED: '0' };

      expect(refusals(() => loaders[process as keyof typeof loaders](unchecked))).toEqual([
        'NODE_TLS_REJECT_UNAUTHORIZED',
      ]);
    },
  );

  it.each(Object.entries({ api: API, worker: WORKER }))(
    'refuses the %s an object storage endpoint in clear text',
    (process, env) => {
      const load = loaders[process as keyof typeof loaders];
      const storage = {
        ...env,
        S3_REGION: 'auto',
        S3_BUCKET: 'pm-files',
        S3_ACCESS_KEY_ID: 'sweep-key-id',
        S3_SECRET_ACCESS_KEY: 'sweep-secret-value',
      };
      const plain = { ...storage, S3_ENDPOINT: 'http://files.internal:9000' };

      expect(refusals(() => load(plain))).toEqual(['S3_ENDPOINT']);
      expect(refusals(() => load({ ...plain, S3_ALLOW_PLAINTEXT: 'true' }))).toEqual([]);
      expect(refusals(() => load({ ...storage, S3_ENDPOINT: 'https://files.internal' }))).toEqual(
        [],
      );
      expect(refusals(() => load({ ...plain, DEPLOYMENT_PROFILE: 'demo' }))).toEqual([]);
    },
  );

  it('does not ask a demo for TLS', () => {
    const env = {
      ...API,
      DEPLOYMENT_PROFILE: 'demo',
      DATABASE_URL: withoutTls(database('pm_app')),
      VALKEY_URL: withoutTls(VALKEY),
    };

    expect(refusals(() => loadConfig(env))).toEqual([]);
  });
});
