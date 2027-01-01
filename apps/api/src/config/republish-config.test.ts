import { describe, expect, it } from 'vitest';
import { ConfigValidationError } from './load-config.js';
import { loadRepublishConfig } from './republish-config.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const environment = {
  NODE_ENV: 'test',
  DEPLOYMENT_PROFILE: 'production',
  ...TEST_SCANNER,
  TELEMETRY_MODE: 'off',
  CLIENT_NAME: 'acme-build',
  APP_VERSION: 'v1.4.2',
  APP_COMMIT: '0123abc',
  VALKEY_URL: 'rediss://:valkey-fixture-password@localhost:6379',
  EVENTS_RELAY_DATABASE_URL:
    'postgres://pm_relay:relay-fixture-password@localhost:5432/pm?sslmode=verify-full',
  DATABASE_URL: 'postgres://pm_app:app-fixture-password@localhost:5432/pm?sslmode=verify-full',
  EVENTS_SIGNING_KEY_ID: 'k1',
  EVENTS_SIGNING_PRIVATE_KEY: 'c2lnbmluZw==',
};

function problems(databaseUrl: string | undefined, profile = 'production'): string[] {
  try {
    loadRepublishConfig({
      ...environment,
      DEPLOYMENT_PROFILE: profile,
      DATABASE_URL: databaseUrl,
    });
    return [];
  } catch (error) {
    if (!(error instanceof ConfigValidationError)) {
      throw error;
    }
    return error.issues.map((issue) => `${issue.variable}: ${issue.problem}`);
  }
}

describe('the configuration of the republish command', () => {
  it('accepts both logins of a production installation', () => {
    expect(problems(environment.DATABASE_URL)).toEqual([]);
  });

  it('needs the application’s login, for the audit log', () => {
    expect(problems(undefined)).toEqual([expect.stringContaining('DATABASE_URL: is required')]);
  });

  it.each(['demo', 'production'])('refuses the migration owner in the %s profile', (profile) => {
    expect(
      problems(
        'postgres://pm_migrator:a-long-fixture-password@db:5432/pm?sslmode=verify-full',
        profile,
      ),
    ).toEqual([expect.stringContaining('migration owner')]);
  });

  it('refuses a development default password outside the local profile', () => {
    expect(problems('postgres://pm_app:pm_app_dev@db:5432/pm?sslmode=verify-full', 'demo')).toEqual(
      [expect.stringContaining('default password')],
    );
  });

  it('refuses a password too short to redact in production', () => {
    expect(problems('postgres://pm_app:ab@db:5432/pm?sslmode=verify-full')).toEqual([
      expect.stringMatching(/^DATABASE_URL: /),
    ]);
  });
});
