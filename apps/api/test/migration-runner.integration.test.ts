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
