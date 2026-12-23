import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEV_PASSWORDS, startPostgres, type PostgresFixture } from './support/infrastructure.js';
import { prepareRunner, type RunnerResult } from './support/migration-runner.js';

/** What an operator reads when a migration fails: the runner's log, from the real runner. */
describe('migration runner failure log', () => {
  let postgres: PostgresFixture;
  let database = 0;

  beforeAll(async () => {
    postgres = await startPostgres();
  });
  afterAll(async () => {
    await postgres.stop();
  });

  /** Runs one failing migration against its own fresh database. */
  async function runFailing(sql: string, rewrite = (url: string) => url): Promise<RunnerResult> {
    database += 1;
    const name = `runner_${String(database)}`;
    await postgres.adminPool.query(`CREATE DATABASE ${name} OWNER pm_migrator`);
    const url = new URL(postgres.urlFor('pm_migrator'));
    url.pathname = `/${name}`;
    const runner = prepareRunner([sql]);
    try {
      return await runner.run(rewrite(url.toString()));
    } finally {
      runner.remove();
    }
  }

  const failure = (result: RunnerResult) => {
    expect(result.exitCode).toBe(1);
    expect(result.output).not.toContain(DEV_PASSWORDS.pm_migrator);
    expect(result.output).not.toMatch(/postgres(ql)?:\/\//);
    return result.lines.find((line) => line['level'] === 'error');
  };

  it.each([
    ['demo', true],
    ['production', false],
  ])('opts a %s database in to more than one tenant: %s', async (profile, optedIn) => {
    database += 1;
    const name = `runner_${String(database)}`;
    await postgres.adminPool.query(`CREATE DATABASE ${name} OWNER pm_migrator`);
    const url = new URL(postgres.urlFor('pm_migrator'));
    url.pathname = `/${name}`;
    const runner = prepareRunner([
      'CREATE TABLE installation (multiple_tenants_allowed boolean NOT NULL);\n--> statement-breakpoint\nINSERT INTO installation VALUES (false);',
    ]);
    const owner = new pg.Client({ connectionString: url.toString() });
    try {
      // The container speaks no TLS.
      const result = await runner.run(url.toString(), undefined, {
        DEPLOYMENT_PROFILE: profile,
        DATABASE_ALLOW_PLAINTEXT: 'true',
      });
      expect(result.exitCode).toBe(0);
      await owner.connect();
      const { rows } = await owner.query('select multiple_tenants_allowed from installation');
      expect(rows).toEqual([{ multiple_tenants_allowed: optedIn }]);
    } finally {
      await owner.end();
      runner.remove();
    }
  });

  it.each([
    ['the production profile', { DEPLOYMENT_PROFILE: 'production' }],
    ['an image that names no profile', { NODE_ENV: 'production' }],
  ])('refuses a URL without verified TLS in %s', async (_name, env) => {
    const runner = prepareRunner(['SELECT 1;']);
    try {
      const result = await runner.run(postgres.urlFor('pm_migrator'), undefined, env);
      expect(failure(result)).toMatchObject({
        cause: expect.stringContaining('sslmode=verify-full') as unknown,
      });
      expect(result.output).toContain('DATABASE_ALLOW_PLAINTEXT=true');
    } finally {
      runner.remove();
    }
  });

  it.each([
    [
      'certificate checks switched off',
      { DEPLOYMENT_PROFILE: 'production', NODE_TLS_REJECT_UNAUTHORIZED: '0' },
      'NODE_TLS_REJECT_UNAUTHORIZED must not be 0',
    ],
    [
      'a profile it does not know',
      { DEPLOYMENT_PROFILE: 'Production' },
      'DEPLOYMENT_PROFILE must be one of',
    ],
  ])('refuses %s before it connects', async (_name, env, cause) => {
    const runner = prepareRunner(['SELECT 1;']);
    try {
      const result = await runner.run(
        `${postgres.urlFor('pm_migrator')}?sslmode=verify-full`,
        undefined,
        env,
      );
      expect(failure(result)).toMatchObject({ cause: expect.stringContaining(cause) as unknown });
    } finally {
      runner.remove();
    }
  });

  it('names the missing role, with the SQLSTATE and the server message', async () => {
    const result = await runFailing('CREATE TABLE t (id int);\nGRANT SELECT ON t TO pm_absent;');
    expect(failure(result)).toMatchObject({
      message: 'Migration failed',
      code: '42704',
      cause: 'role "pm_absent" does not exist',
      missingRole: 'pm_absent',
      hint: expect.stringContaining('database roles') as unknown,
    });
  });

  it('names the object of a failed statement', async () => {
    const result = await runFailing(
      'CREATE TABLE t (id int NOT NULL);\n--> statement-breakpoint\nINSERT INTO t VALUES (NULL);',
    );
    expect(failure(result)).toMatchObject({ code: '23502', table: 't', column: 'id' });
  });

  it('does not repeat a data value that the server message quotes', async () => {
    const result = await runFailing(
      "CREATE TABLE t (v text);\n--> statement-breakpoint\nINSERT INTO t VALUES ('PRIVATE-VALUE');\n--> statement-breakpoint\nSELECT v::int FROM t;",
    );
    const line = failure(result);
    expect(line).toMatchObject({ code: '22P02' });
    expect(result.output).not.toContain('PRIVATE-VALUE');
  });

  it('does not repeat a quoted value in a data message that has no colon', async () => {
    const result = await runFailing(
      "CREATE TABLE t (v int);\n--> statement-breakpoint\nINSERT INTO t VALUES ('123456789012345');",
    );
    const line = failure(result);
    expect(line).toMatchObject({
      code: '22003',
      cause: 'value [value] is out of range for type integer',
    });
    // The statement text is the migration's own; the server's message is what must not echo data.
    expect(line?.['cause']).not.toContain('123456789012345');
  });

  it('does not repeat a quoted value that itself contains a colon', async () => {
    const result = await runFailing("SELECT now() AT TIME ZONE 'PRIVATE:VALUE';");
    const line = failure(result);
    expect(line).toMatchObject({ code: '22023', cause: 'time zone [value] not recognized' });
    expect(line?.['cause']).not.toContain('PRIVATE');
  });

  it('reports the first inner error of an AggregateError, scrubbed', async () => {
    const preload = `
      import pg from 'pg';
      pg.Pool.prototype.query = async () => {
        const inner = new Error('connect ECONNREFUSED for ' + process.env.DATABASE_MIGRATION_URL);
        throw new AggregateError([Object.assign(inner, { code: 'ECONNREFUSED' })]);
      };`;
    const runner = prepareRunner();
    try {
      const result = await runner.run(postgres.urlFor('pm_migrator'), preload);
      expect(failure(result)).toMatchObject({
        code: 'ECONNREFUSED',
        cause: 'connect ECONNREFUSED for [connection url]',
      });
    } finally {
      runner.remove();
    }
  });

  it('removes a connection URL or password that reaches an error message', async () => {
    const echo = `postgres://pm_migrator:${DEV_PASSWORDS.pm_migrator}@db.invalid/pm`;
    const result = await runFailing(
      `DO $$ BEGIN RAISE EXCEPTION 'probe % %', '${echo}', '${DEV_PASSWORDS.pm_migrator}'; END $$;`,
    );
    expect(failure(result)).toMatchObject({ code: 'P0001' });
  });

  it('reports a rejected password by SQLSTATE without showing it', async () => {
    const wrong = 'wrong-password-probe';
    const result = await runFailing('SELECT 1;', (url) =>
      url.replace(DEV_PASSWORDS.pm_migrator, wrong),
    );
    expect(failure(result)).toMatchObject({ code: '28P01' });
    expect(result.output).not.toContain(wrong);
  });
});
