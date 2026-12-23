/**
 * P-DUE: a revision that had reached the consultant before the date was kept gets the date its
 * step is already due, although the schema owner has no policy on the tables it reads and writes.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { databaseUpTo, type PartlyMigrated } from './support/migrate-up-to.js';
import { migrationUnit } from './support/migration-stepping.js';

/** Left to the system's clean-up of its temporary folder. */
const SCRATCH = mkdtempSync(join(tmpdir(), 'due-'));
const [tenantId, projectId, instanceId] = [randomUUID(), randomUUID(), randomUUID()];
const [sent, unreached] = [randomUUID(), randomUUID()];
const stepId = randomUUID();

let server: PostgresFixture;
let upgrade: PartlyMigrated;

/**
 * A row as an older release left it: the named values, and for every other column that must hold
 * something a value of its type. Parents and triggers are left out (`replica`).
 */
async function insert(table: string, values: Record<string, unknown>): Promise<void> {
  const { rows } = await upgrade.admin.query<{ name: string; type: string }>(
    `select column_name as name, udt_name as type from information_schema.columns
      where table_name = $1 and is_nullable = 'NO' and column_default is null`,
    [table],
  );
  const filler: Record<string, unknown> = {
    uuid: randomUUID(),
    text: 'x',
    int4: 1,
    int8: 1,
    bool: false,
    timestamptz: '2026-12-01T00:00:00Z',
    jsonb: '{}',
    _uuid: '{}',
    _text: '{}',
  };
  const row = {
    ...Object.fromEntries(rows.map(({ name, type }) => [name, filler[type]])),
    ...values,
  };
  const names = Object.keys(row);
  const client = await upgrade.admin.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `insert into ${table} (${names.join(', ')})
       values (${names.map((_, index) => `$${String(index + 1)}`).join(', ')})`,
      Object.values(row),
    );
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  server = await startPostgres();
  const before = migrationUnit('P-DUE').stopBefore - 1;
  upgrade = await databaseUpTo(server, SCRATCH, 'due_upgrade', before);
  const scope = { tenant_id: tenantId, project_id: projectId };
  for (const [id, instance] of [
    [sent, instanceId],
    [unreached, randomUUID()],
  ]) {
    await insert('submittal_revisions', {
      ...scope,
      id,
      state: 'in_review',
      title_en: 'Tile',
      workflow_instance_id: instance,
      workflow_cycle: 1,
      submitted_at: '2026-12-01T06:00:00Z',
    });
  }
  await insert('grt_workflow_step', {
    ...scope,
    id: stepId,
    instance_id: instanceId,
    cycle: 1,
    step_key: 'consultantReview',
    status: 'open',
    // 21:00 UTC is already the 16th in the UAE.
    due_at: '2026-12-15T21:00:00Z',
  });
  await insert('submittal_review_steps', {
    ...scope,
    submittal_revision_id: sent,
    workflow_step_id: stepId,
    step_key: 'consultantReview',
  });
  await upgrade.finish();
});

afterAll(async () => {
  await upgrade.close();
  await server.stop();
});

describe('the upgrade that gives revisions their review date', () => {
  const dueOf = async (id: string | undefined) =>
    (
      await upgrade.admin.query<{ due: string | null }>(
        `select review_due_on::text as due from submittal_revisions where id = $1`,
        [id],
      )
    ).rows[0]?.due;

  it('fills the date of the step for a revision the consultant holds', async () => {
    expect(await dueOf(sent)).toBe('2026-12-16');
  });

  it('leaves a revision that has not reached the consultant without one', async () => {
    expect(await dueOf(unreached)).toBeNull();
  });

  it('puts row security back on what it lifted it from', async () => {
    const { rows } = await upgrade.admin.query<{ forced: boolean }>(
      `select relforcerowsecurity as forced from pg_class
        where relname in ('submittal_revisions', 'submittal_review_steps', 'grt_workflow_step')`,
    );
    expect(rows.map((row) => row.forced)).toEqual([true, true, true]);
  });
});
