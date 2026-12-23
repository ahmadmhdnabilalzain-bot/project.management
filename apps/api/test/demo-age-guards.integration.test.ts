/**
 * The demo's `age` switches four guards off inside one transaction (infra/render/admin/age.sql).
 * Whatever happens, each is afterwards exactly as it was, and it runs on the demo's data alone.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';

const FILE = new URL('../../../infra/render/admin/age.sql', import.meta.url);
/** As psql runs it: `\g /dev/null` ends a statement and throws its result away. */
const SCRIPT = readFileSync(FILE, 'utf8').replace('\\g /dev/null', ';');
const DEMO_TENANT = '10000000-0000-4000-8000-000000000001';

let postgres: PostgresFixture;

beforeAll(async () => {
  postgres = await startPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

/** As `psql -v ON_ERROR_STOP=1` does it: the first error ends the session, and so the transaction. */
async function run(script: string): Promise<string | null> {
  const client = await postgres.adminPool.connect();
  try {
    await client.query(script);
    return null;
  } catch (error) {
    await client.query('rollback');
    return (error as Error).message;
  } finally {
    client.release();
  }
}

const guards = async (): Promise<unknown[]> =>
  (
    await postgres.adminPool.query<Record<string, string>>(
      `select tgname as name, tgenabled::text as mode from pg_trigger
        where tgname in ('submittal_revisions_evidence', 'submittal_files_follow_revision',
          'submittal_review_due_is_kept', 'grt_workflow_decision_append_only') order by 1`,
    )
  ).rows;

const forced = async (): Promise<unknown[]> =>
  (
    await postgres.adminPool.query<Record<string, string>>(
      `select relname from pg_class where relnamespace = 'public'::regnamespace
        and relforcerowsecurity order by 1`,
    )
  ).rows;

describe('age.sql', () => {
  it('refuses a database that does not carry the demo’s mark', async () => {
    const before = [await guards(), await forced()];

    expect(await run(SCRIPT)).toMatch(/does not hold the demo/);

    expect([await guards(), await forced()]).toEqual(before);
  });

  it('leaves every guard as it was when it succeeds', async () => {
    await postgres.adminPool.query<Record<string, string>>(
      `insert into tenants (id, name) values ($1, 'Cedar Plateau (demo)')`,
      [DEMO_TENANT],
    );
    const before = [await guards(), await forced()];
    expect(before[0]).toHaveLength(4);
    // As migration 0014 declares it: it fires even for a replication session.
    expect(before[0]).toContainEqual({ name: 'grt_workflow_decision_append_only', mode: 'A' });

    expect(await run(SCRIPT)).toBeNull();

    expect([await guards(), await forced()]).toEqual(before);
  });

  it('leaves every guard as it was wherever it fails', async () => {
    const before = [await guards(), await forced()];
    const lines = SCRIPT.split('\n');
    const starts = lines.flatMap((line, at) =>
      /^(ALTER|CREATE|UPDATE|SELECT|DO|SET|COMMIT)\b/.test(line) ? [at] : [],
    );
    expect(starts.length).toBeGreaterThan(15);

    for (const at of starts) {
      const broken = [...lines.slice(0, at), 'SELECT 1/0;', ...lines.slice(at)].join('\n');
      expect(await run(broken), lines[at]).toMatch(/division by zero/);
      expect([await guards(), await forced()], lines[at]).toEqual(before);
    }
  });
});
