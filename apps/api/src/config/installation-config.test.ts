import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigValidationError, loadConfig } from './index.js';
import { authTestEnvironment } from './auth-test-environment.js';
import { readInstallation } from './client-folder-config.js';
import { loadRelayConfig, loadWorkerConfig } from './process-config.js';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const identity = { CLIENT_NAME: 'acme-build', APP_VERSION: 'v1.4.2', APP_COMMIT: COMMIT };
const expected = { client: 'acme-build', version: 'v1.4.2', commit: COMMIT };

const database = 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full';
/** Outside `local` the API also needs object storage and browser sessions. */
const api = {
  ...authTestEnvironment,
  NODE_ENV: 'test',
  DATABASE_URL: database,
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'test-key-id',
  S3_SECRET_ACCESS_KEY: 'test-secret-value',
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
};
const shared = { NODE_ENV: 'test', TELEMETRY_MODE: 'off', VALKEY_URL: 'rediss://localhost:6379' };
const relay = {
  ...shared,
  EVENTS_RELAY_DATABASE_URL: 'postgres://pm_relay:pw@localhost:5432/pm?sslmode=verify-full',
  EVENTS_SIGNING_KEY_ID: 'k1',
  EVENTS_SIGNING_PRIVATE_KEY: 'a2V5',
};
const worker = {
  ...shared,
  DATABASE_URL: database,
  EVENTS_VERIFY_PUBLIC_KEYS: 'k1:a2V5',
  // These tests are about who the installation is: no store and no timer login needed.
  ATTACHMENT_ORPHAN_SWEEP: 'off',
  MODULES_DISABLED: 'quality,client-decisions,document-control,tendering',
  WORKFLOW_TIMERS: 'off',
  AUDIT_VERIFY_DATABASE_URL: 'postgres://pm_auditor:pw@localhost:5432/pm?sslmode=verify-full',
};

const loaders = {
  api: (extra: Record<string, string>) => loadConfig({ ...api, ...extra }),
  relay: (extra: Record<string, string>) => loadRelayConfig({ ...relay, ...extra }),
  worker: (extra: Record<string, string>) =>
    loadWorkerConfig({ ...worker, ...extra }, { withRelay: false }),
};

describe.each(Object.entries(loaders))('installation identity of the %s process', (_name, load) => {
  it('reads the client name, release version and commit', () => {
    expect(load(identity)).toMatchObject(expected);
  });

  it('says so when the client name and commit are not set, and when they are blank', () => {
    const unset = { client: 'unset', version: '0.0.0-dev', commit: 'unset' };
    expect(load({})).toMatchObject(unset);
    expect(load({ CLIENT_NAME: ' ', APP_COMMIT: '', APP_VERSION: '' })).toMatchObject(unset);
  });

  it.each([
    ['CLIENT_NAME', 'Acme Building LLC'],
    ['CLIENT_NAME', 'a'.repeat(64)],
    ['APP_COMMIT', 'main'],
    ['APP_VERSION', 'one two'],
  ])('refuses a bad %s in the demo without echoing it (%s)', (variable, value) => {
    let failure: unknown;
    try {
      load({ DEPLOYMENT_PROFILE: 'demo', [variable]: value });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(ConfigValidationError);
    expect((failure as ConfigValidationError).issues.map((issue) => issue.variable)).toEqual([
      variable,
    ]);
    expect((failure as Error).message).not.toContain(value);
  });

  it('starts in the local profile with a bad value, and logs it as invalid', () => {
    const bad = { CLIENT_NAME: 'Acme LLC', APP_VERSION: 'one two', APP_COMMIT: 'main' };

    expect(load({ DEPLOYMENT_PROFILE: 'local', ...bad })).toMatchObject({
      client: 'invalid',
      version: 'invalid',
      commit: 'invalid',
    });
  });
});

describe.each(Object.entries(loaders))(
  'the %s process in the production profile',
  (_name, load) => {
    const problems = (extra: Record<string, string>): string[] => {
      try {
        load({ DEPLOYMENT_PROFILE: 'production', ...extra });
      } catch (error) {
        return (error as ConfigValidationError).issues.map((issue) => issue.variable);
      }
      return [];
    };

    it.each(['CLIENT_NAME', 'APP_VERSION', 'APP_COMMIT'])('refuses to start without %s', (key) => {
      const { [key]: _left, ...rest } = identity as Record<string, string>;
      expect(problems(rest)).toContain(key);
      expect(problems({ ...identity, [key]: ' ' })).toContain(key);
    });

    it('raises no issue about them when all three are set', () => {
      expect(problems(identity).filter((name) => name in identity)).toEqual([]);
    });

    it.each(['local', 'demo'])('does not require them in the %s profile', (profile) => {
      expect(problems({ DEPLOYMENT_PROFILE: profile }).filter((name) => name in identity)).toEqual(
        [],
      );
    });
  },
);

describe('readInstallation (used before the configuration is accepted)', () => {
  it('reads the same values as the loaders', () => {
    expect(readInstallation(identity)).toEqual(expected);
  });

  it('never throws: a rejected value reads as invalid and the others survive', () => {
    expect(readInstallation({ ...identity, CLIENT_NAME: 'Not A Slug' })).toEqual({
      ...expected,
      client: 'invalid',
    });
  });
});

/** A copy of the product built with a client folder that names `acme-build`. */
const clientDirectory = mkdtempSync(join(tmpdir(), 'client-'));
writeFileSync(
  join(clientDirectory, 'settings.json'),
  JSON.stringify({
    schemaVersion: 1,
    client: { slug: 'acme-build', displayName: { en: 'Acme', ar: 'أكمي' } },
  }),
);
afterAll(() => {
  rmSync(clientDirectory, { recursive: true });
});

describe.each(Object.entries(loaders))('the %s process of a client copy', (_name, load) => {
  const folder = { CLIENT_DIR: clientDirectory, DEPLOYMENT_PROFILE: 'demo' };

  it("takes the client from the folder's slug when CLIENT_NAME is not set", () => {
    expect(load(folder)).toMatchObject({ client: 'acme-build' });
  });

  it("refuses a CLIENT_NAME that is not the folder's slug, without echoing either", () => {
    let failure: unknown;
    try {
      load({ ...folder, CLIENT_NAME: 'other-client' });
    } catch (error) {
      failure = error;
    }
    expect((failure as ConfigValidationError).issues.map((issue) => issue.variable)).toEqual([
      'CLIENT_NAME',
    ]);
    expect((failure as Error).message).not.toMatch(/other-client|acme-build/);
  });

  it('accepts the matching CLIENT_NAME, and any CLIENT_NAME in the local profile', () => {
    expect(load({ ...folder, CLIENT_NAME: 'acme-build' })).toMatchObject({ client: 'acme-build' });
    expect(
      load({ ...folder, DEPLOYMENT_PROFILE: 'local', CLIENT_NAME: 'other-client' }),
    ).toMatchObject({ client: 'other-client' });
  });
});

it('readInstallation survives a client folder it cannot read', () => {
  expect(readInstallation({ ...identity, CLIENT_DIR: '/does/not/exist' })).toEqual(expected);
});
