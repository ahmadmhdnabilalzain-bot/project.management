import { describe, expect, it } from 'vitest';
import { ConfigValidationError, loadConfig } from './index.js';
import { readInstallation } from './installation-config.js';
import { loadRelayConfig, loadWorkerConfig } from './process-config.js';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const identity = { CLIENT_NAME: 'acme-build', APP_VERSION: 'v1.4.2', APP_COMMIT: COMMIT };
const expected = { client: 'acme-build', version: 'v1.4.2', commit: COMMIT };

const api = { NODE_ENV: 'test', DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm' };
const shared = { NODE_ENV: 'test', TELEMETRY_MODE: 'off', VALKEY_URL: 'redis://localhost:6379' };
const relay = {
  ...shared,
  EVENTS_RELAY_DATABASE_URL: 'postgres://pm_relay:pw@localhost:5432/pm',
  EVENTS_SIGNING_KEY_ID: 'k1',
  EVENTS_SIGNING_PRIVATE_KEY: 'a2V5',
};
const worker = {
  ...shared,
  DATABASE_URL: api.DATABASE_URL,
  EVENTS_VERIFY_PUBLIC_KEYS: 'k1:a2V5',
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
  ])('refuses to start on a bad %s without echoing it (%s)', (variable, value) => {
    let failure: unknown;
    try {
      load({ [variable]: value });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(ConfigValidationError);
    expect((failure as ConfigValidationError).issues.map((issue) => issue.variable)).toEqual([
      variable,
    ]);
    expect((failure as Error).message).not.toContain(value);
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
