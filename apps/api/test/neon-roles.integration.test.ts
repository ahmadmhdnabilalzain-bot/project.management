import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAllMigrations } from './support/apply-migrations.js';
import { LOGIN_ROLES, NO_LOGIN_ROLES } from './support/database-roles.js';
import { prepareRunner, type Runner } from './support/migration-runner.js';
import { createPoolShutdownGuard } from './support/pool-shutdown.js';
import { POSTGRES_IMAGE } from './support/postgres-image.js';

/**
 * A fresh deployment, set up as documented: the REAL infra/neon/01-app-roles.sql run with psql by
 * a database owner that is not a superuser (like Neon's project owner), then the real migration
 * runner as pm_migrator. The local init script is deliberately not used here.
 */
const SCRIPT = fileURLToPath(new URL('../../../infra/neon/01-app-roles.sql', import.meta.url));
const SCRIPT_IN_CONTAINER = '/tmp/01-app-roles.sql';
const KEYCLOAK_SCRIPT = fileURLToPath(
  new URL('../../../infra/neon/02-keycloak-role.sql', import.meta.url),
);
const KEYCLOAK_IN_CONTAINER = '/tmp/02-keycloak-role.sql';
const OWNER = 'neondb_owner';
const PASSWORD_VARIABLES = {
  pm_migrator: 'PM_MIGRATOR_PASSWORD',
  pm_app: 'PM_APP_PASSWORD',
  pm_relay: 'PM_RELAY_PASSWORD',
  pm_timer: 'PM_TIMER_PASSWORD',
  pm_auditor: 'PM_AUDITOR_PASSWORD',
  pm_attachment_sweeper: 'PM_ATTACHMENT_SWEEPER_PASSWORD',
} as const;
type Role = keyof typeof PASSWORD_VARIABLES;

function passwords(): Record<string, string> {
  return Object.fromEntries(
    Object.values(PASSWORD_VARIABLES).map((name) => [name, randomBytes(18).toString('hex')]),
  );
}

describe('Neon role script on a fresh database', () => {
  let container: StartedPostgreSqlContainer;
  let runner: Runner;
  let environment = passwords();
  const shutdown = createPoolShutdownGuard();

  const runScript = (env: Record<string, string>) =>
    container.exec(
      ['psql', '-v', 'ON_ERROR_STOP=1', '-U', OWNER, '-d', 'app', '-f', SCRIPT_IN_CONTAINER],
      { env },
    );

  const urlFor = (role: Role): string =>
    `postgres://${role}:${environment[PASSWORD_VARIABLES[role]] ?? ''}@${container.getHost()}:${String(container.getPort())}/app`;

  async function queryAs<Row extends pg.QueryResultRow>(role: Role, sql: string): Promise<Row[]> {
    const pool = shutdown.watch(new pg.Pool({ connectionString: urlFor(role), max: 1 }));
    try {
      return (await pool.query<Row>(sql)).rows;
    } finally {
      await pool.end();
    }
  }

  beforeAll(async () => {
    container = await new PostgreSqlContainer(POSTGRES_IMAGE)
      .withDatabase('app')
      .withCopyFilesToContainer([
        { source: SCRIPT, target: SCRIPT_IN_CONTAINER },
        { source: KEYCLOAK_SCRIPT, target: KEYCLOAK_IN_CONTAINER },
      ])
      .start();
    const admin = shutdown.watch(
      new pg.Pool({ connectionString: container.getConnectionUri(), max: 1 }),
    );
    await admin.query(`CREATE ROLE ${OWNER} LOGIN NOSUPERUSER CREATEDB CREATEROLE BYPASSRLS`);
    await admin.query(`ALTER DATABASE app OWNER TO ${OWNER}`);
    await admin.end();
    runner = prepareRunner();
  });

  afterAll(async () => {
    runner.remove();
    shutdown.beginShutdown();
    await container.stop();
  });

  it('runs to its OK line, and again to rotate the passwords', async () => {
    const first = await runScript(environment);
    expect(first.output).toContain('OK:');
    expect(first.exitCode).toBe(0);

    environment = passwords();
    const second = await runScript(environment);
    expect(second.output).not.toMatch(/WARNING|ERROR/);
    expect(second.exitCode).toBe(0);
  });

  it('lets the migration runner apply every migration on the first try', async () => {
    const run = await runner.run(urlFor('pm_migrator'));
    expect(run.output).toContain('Migrations are up to date');
    expect(run.exitCode).toBe(0);

    const pool = shutdown.watch(new pg.Pool({ connectionString: urlFor('pm_migrator'), max: 1 }));
    try {
      await applyAllMigrations(pool); // drafts, which the runner never applies
    } finally {
      await pool.end();
    }
    const [tables] = await queryAs<{ tenants: string | null; outbox: string | null }>(
      'pm_migrator',
      `SELECT to_regclass('public.tenants') AS tenants, to_regclass('public.outbox_event') AS outbox`,
    );
    expect(tables).toEqual({ tenants: 'tenants', outbox: 'outbox_event' });
  });

  it.each(LOGIN_ROLES)('%s connects and has no privileged attribute', async (role) => {
    const [attributes] = await queryAs(
      role,
      `SELECT current_user AS name, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication
       FROM pg_roles WHERE rolname = current_user`,
    );
    expect(attributes).toEqual({
      name: role,
      rolsuper: false,
      rolbypassrls: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
    });
  });

  it.each(NO_LOGIN_ROLES)('%s cannot log in and has no privileged attribute', async (role) => {
    const rows = await queryAs(
      'pm_migrator',
      `SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication
       FROM pg_roles WHERE rolname = '${role}'`,
    );
    expect(rows).toEqual([
      {
        rolcanlogin: false,
        rolsuper: false,
        rolbypassrls: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolreplication: false,
      },
    ]);
  });

  it.each(['pm_app', 'pm_relay', 'pm_timer', 'pm_auditor'] as const)(
    'bounds the statements of %s on the role',
    async (role) => {
      const [settings] = await queryAs(
        role,
        `SELECT current_setting('statement_timeout') AS statement,
              current_setting('idle_in_transaction_session_timeout') AS idle`,
      );
      expect(settings).toEqual({ statement: '10s', idle: '30s' });
    },
  );

  it('gives pm_relay the outbox and nothing to create with', async () => {
    await expect(queryAs('pm_relay', 'SELECT count(*) FROM outbox_event')).resolves.toHaveLength(1);
    await expect(queryAs('pm_relay', 'SELECT count(*) FROM tenants')).rejects.toMatchObject({
      code: '42501',
    });
    await expect(queryAs('pm_relay', 'CREATE TABLE relay_probe (id int)')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('closes the keycloak database to everyone but keycloak and the owner', async () => {
    const admin = shutdown.watch(
      new pg.Pool({ connectionString: container.getConnectionUri(), max: 1 }),
    );
    try {
      await admin.query(`CREATE DATABASE keycloak OWNER ${OWNER}`);
      const env = { KEYCLOAK_DB_PASSWORD: randomBytes(18).toString('hex') };
      for (const attempt of ['first run', 're-run']) {
        const result = await container.exec(
          [
            'psql',
            '-v',
            'ON_ERROR_STOP=1',
            '-U',
            OWNER,
            '-d',
            'keycloak',
            '-f',
            KEYCLOAK_IN_CONTAINER,
          ],
          { env },
        );
        expect(result.output, attempt).not.toMatch(/WARNING|ERROR/);
        expect(result.exitCode, attempt).toBe(0);
      }
      // grantee 0 is PUBLIC; only CONNECT entries are compared.
      const { rows } = await admin.query<{ grantee: string }>(
        `SELECT DISTINCT coalesce(r.rolname, 'PUBLIC') AS grantee
         FROM pg_database d CROSS JOIN LATERAL aclexplode(d.datacl) a
         LEFT JOIN pg_roles r ON r.oid = a.grantee
         WHERE d.datname = 'keycloak' AND a.privilege_type = 'CONNECT'
         ORDER BY 1`,
      );
      expect(rows.map((row) => row.grantee)).toEqual(['keycloak', OWNER]);
    } finally {
      await admin.end();
    }
  });

  it('stops the Keycloak role script with a failing exit code without its password', async () => {
    for (const env of [{}, { KEYCLOAK_DB_PASSWORD: '' }]) {
      const result = await container.exec(
        ['psql', '-U', OWNER, '-d', 'app', '-f', KEYCLOAK_IN_CONTAINER],
        { env },
      );
      expect(result.output).toContain('KEYCLOAK_DB_PASSWORD');
      expect(result.exitCode).not.toBe(0);
    }
  });

  it.each(['PM_RELAY_PASSWORD', 'PM_TIMER_PASSWORD'])(
    'stops with a message when %s is missing or empty',
    async (variable) => {
      const { [variable]: _omitted, ...missing } = environment;
      for (const env of [missing, { ...environment, [variable]: '' }]) {
        const result = await container.exec(
          ['psql', '-U', OWNER, '-d', 'app', '-f', SCRIPT_IN_CONTAINER],
          { env },
        );
        expect(result.output).toContain(variable);
        expect(result.output).not.toContain('OK:');
        expect(result.exitCode).not.toBe(0);
      }
    },
  );
});
