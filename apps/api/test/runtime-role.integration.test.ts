import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import pg from 'pg';
import { loadConfig } from '../src/config/index.js';
import { authTestEnvironment } from '../src/config/auth-test-environment.js';
import { assertRestrictedRuntimeRole } from '../src/platform/database/runtime-role.js';
import {
  type PostgresFixture,
  type ValkeyFixture,
  startPostgres,
  startValkey,
} from './support/infrastructure.js';

/**
 * Row-level security protects nothing from a login that may bypass it. Outside the `local`
 * profile the API must refuse to boot with such a login, and readiness must keep saying so.
 */

let postgres: PostgresFixture;
/** Outside `local` the browser-session module is mandatory and checks its store at startup. */
let sessionValkey: ValkeyFixture;

/** Logins that must be refused, each with the SQL that makes it. Test-only throwaway password. */
const ROLES = {
  t_superuser: ['create role t_superuser login superuser'],
  t_bypassrls: ['create role t_bypassrls login bypassrls', 'grant pm_app to t_bypassrls'],
  t_bypass_member: [
    'create role t_bypass_group nologin bypassrls',
    'create role t_bypass_member login in role t_bypass_group',
  ],
  t_table_owner: [
    'create role t_table_owner login',
    'create table t_owned (id int)',
    'alter table t_owned owner to t_table_owner',
  ],
  t_owner_member: ['create role t_owner_member login in role pm_migrator'],
  t_relay_member: ['create role t_relay_member login in role pm_relay'],
  t_relay_app: ['create role t_relay_app login in role pm_relay, pm_app'],
  t_relay_notification: [
    'create role t_relay_notification login in role pm_relay, pm_notification_definer',
  ],
  // Each of these roles has policies of its own that reach past one request's scope.
  t_timer_member: ['create role t_timer_member login in role pm_app, pm_timer'],
  t_definer_member: ['create role t_definer_member login in role pm_app, pm_workflow_definer'],
  t_grant_definer_member: [
    'create role t_grant_definer_member login in role pm_app, pm_grant_definer',
  ],
  t_notification_member: [
    'create role t_notification_member login in role pm_app, pm_notification_definer',
  ],
  t_chat_member: ['create role t_chat_member login in role pm_app, pm_chat'],
  t_contract_member: ['create role t_contract_member login in role pm_app, pm_contract_definer'],
  t_roster_member: ['create role t_roster_member login in role pm_app, pm_roster_definer'],
  t_tender_member: ['create role t_tender_member login in role pm_app, pm_tender_party'],
  t_seal_member: ['create role t_seal_member login in role pm_app, pm_seal'],
  // pm_app may only switch to pm_bidder. Inheriting it would add the bidder's policies to every read.
  t_bidder_inherits: [
    'create role t_bidder_inherits login in role pm_app',
    'grant pm_bidder to t_bidder_inherits with inherit true',
  ],
  // It may add the tenant and grant company roles.
  t_provisioning_member: [
    'create role t_provisioning_member login in role pm_app, pm_provisioning_definer',
  ],
  // Its policy reads every identity row, of every tenant's people.
  t_identity_member: ['create role t_identity_member login in role pm_app, pm_identity'],
  t_super_member: [
    'create role t_super_group nologin superuser',
    'create role t_super_member login in role t_super_group',
  ],
  // Starts every session as pm_app, so only `session_user` shows the bypass.
  t_session_bypass: [
    'create role t_session_bypass login bypassrls',
    'grant pm_app to t_session_bypass',
    'alter role t_session_bypass set role pm_app',
  ],
} as const;
const PASSWORD = 'throwaway-test-only';
const HTTP_OK = 200;
const HTTP_UNAVAILABLE = 503;

beforeAll(async () => {
  [postgres, sessionValkey] = await Promise.all([startPostgres(), startValkey()]);
  const setup = [
    ...Object.entries(ROLES).flatMap(([role, statements]) => [
      ...statements,
      `alter role ${role} password '${PASSWORD}'`,
    ]),
    // Outside `local` the configuration refuses the development password.
    `alter role pm_app password '${PASSWORD}'`,
  ];
  // One at a time: a grant needs the role made by the statement before it.
  await setup.reduce(async (previous, statement) => {
    await previous;
    await postgres.adminPool.query(statement);
  }, Promise.resolve());
});

afterAll(async () => {
  await Promise.all([postgres.stop(), sessionValkey.stop()]);
});

const urlAs = (role: string): string => {
  const url = new URL(postgres.urlFor('pm_app'));
  url.username = role;
  url.password = PASSWORD;
  return url.toString();
};

const boot = (databaseUrl: string, profile: 'local' | 'demo') =>
  createApp(
    loadConfig({
      NODE_ENV: 'test',
      DEPLOYMENT_PROFILE: profile,
      TELEMETRY_MODE: 'off',
      LOG_LEVEL: 'silent',
      DATABASE_URL: databaseUrl,
      S3_REGION: 'auto',
      S3_BUCKET: 'pm-files',
      S3_ACCESS_KEY_ID: 'test-key-id',
      S3_SECRET_ACCESS_KEY: 'test-secret-value',
      ...authTestEnvironment,
      SESSION_KEY_PROVIDER: 'local',
      // No key store here, and neither profile booted below requires one.
      CRYPTO_KEY_PROVIDER: '',
      CRYPTO_ESCROW_KEY_FILE: '',
      SESSION_VALKEY_URL: sessionValkey.url,
      S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
      S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
    }),
  );

const readiness = async (app: Awaited<ReturnType<typeof boot>>): Promise<number> => {
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const response = await app.inject({ method: 'GET', url: '/api/ready' });
  return response.statusCode;
};

describe('the login of the relay process', () => {
  const check = async (url: string): Promise<void> => {
    const pool = new pg.Pool({ connectionString: url, max: 1 });
    try {
      await assertRestrictedRuntimeRole(pool, 'relay');
    } finally {
      await pool.end();
    }
  };

  it('accepts pm_relay', async () => {
    await expect(check(postgres.urlFor('pm_relay'))).resolves.toBeUndefined();
  });

  it.each([
    ['the API login', 'pm_app', /is not the event relay role/],
    ['a superuser', 't_superuser', /superuser/],
    ['a relay member that also holds pm_app', 't_relay_app', /runtime role \(pm_app\)/],
    ['a relay member of the notification definer', 't_relay_notification', /notification definer/],
  ])('refuses %s and names its own variable', async (_name, role, reason) => {
    const url = urlAs(role);

    const attempt = check(url);

    await expect(attempt).rejects.toThrow(reason);
    await expect(attempt).rejects.toThrow(/EVENTS_RELAY_DATABASE_URL/);
  });
});

describe('booting outside the local profile', () => {
  it.each(Object.keys(ROLES))('is refused for the login %s', async (role) => {
    const attempt = boot(urlAs(role), 'demo');

    await expect(attempt).rejects.toMatchObject({ name: 'PrivilegedRuntimeRoleError' });
  });

  it('never prints the database URL or password in the refusal', async () => {
    const error = await boot(urlAs('t_superuser'), 'demo').then(
      () => new Error('booted'),
      (reason: unknown) => reason as Error,
    );

    expect(error.message).toContain('superuser');
    expect(`${error.message}\n${String(error.stack)}`).not.toContain(PASSWORD);
    expect(error.message).not.toContain('postgres://');
  });

  it('is refused when the role cannot be verified because the database is unreachable', async () => {
    const attempt = boot('postgres://pm_app:pw@127.0.0.1:1/pm', 'demo');

    await expect(attempt).rejects.toMatchObject({ name: 'RuntimeRoleUnverifiedError' });
  });

  it('accepts pm_app and reports ready', async () => {
    const app = await boot(urlAs('pm_app'), 'demo');

    expect(await readiness(app)).toBe(HTTP_OK);
    await app.close();
  });

  it('reports not ready once the login gains a bypass after startup', async () => {
    const app = await boot(urlAs('pm_app'), 'demo');
    expect(await readiness(app)).toBe(HTTP_OK);

    await postgres.adminPool.query('alter role pm_app bypassrls');
    try {
      const response = await app.inject({ method: 'GET', url: '/api/ready' });
      expect(response.statusCode).toBe(HTTP_UNAVAILABLE);
    } finally {
      await postgres.adminPool.query('alter role pm_app nobypassrls');
      await app.close();
    }
  });
});

describe('the local profile', () => {
  it('still boots and reports ready with a superuser, for local tooling', async () => {
    const app = await boot(postgres.adminPool.options.connectionString ?? '', 'local');

    expect(await readiness(app)).toBe(HTTP_OK);
    await app.close();
  });
});
