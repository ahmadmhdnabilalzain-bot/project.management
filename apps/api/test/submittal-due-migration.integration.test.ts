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
const [tenantId, projectId] = [randomUUID(), randomUUID()];
const scope = { tenant_id: tenantId, project_id: projectId };
const [sent, unreached, undated, recalled] = [
  randomUUID(),
  randomUUID(),
  randomUUID(),
  randomUUID(),
];

let server: PostgresFixture;
let upgrade: PartlyMigrated;

/** A revision whose review had reached the consultant, with what its step then held. */
async function reached(revisionId: string, state: string, step: Record<string, unknown>) {
  const [instance, stepId] = [randomUUID(), randomUUID()];
  await revision(revisionId, state, instance);
  await insert('grt_workflow_step', {
    ...scope,
    id: stepId,
    instance_id: instance,
    cycle: 1,
    step_key: 'consultantReview',
    status: 'open',
    ...step,
  });
  await insert('submittal_review_steps', {
    ...scope,
    submittal_revision_id: revisionId,
    workflow_step_id: stepId,
    step_key: 'consultantReview',
  });
}

const revision = (id: string, state: string, instance: string) =>
  insert('submittal_revisions', {
    ...scope,
    id,
    state,
    title_en: 'Tile',
    workflow_instance_id: instance,
    workflow_cycle: 1,
    submitted_at: '2026-12-01T06:00:00Z',
  });

/**
 * A row as an older release left it: the named values, and for every other column that must hold
 * something a value of its type. Parents and triggers are left out (`replica`).
 */
async function insert(
  table: string,
  values: Record<string, unknown>,
  { triggers = false } = {},
): Promise<void> {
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
    if (!triggers) await client.query('set local session_replication_role = replica');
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
  // 21:00 UTC is already the 16th in the UAE.
  await reached(sent, 'in_review', { due_at: '2026-12-15T21:00:00Z' });
  await revision(unreached, 'in_review', randomUUID());
  // An early chain gave the step no date. Fourteen days on is Saturday the 19th, and the 21st is
  // a holiday of this tenant.
  await reached(undated, 'in_review', { opened_at: '2026-12-05T06:00:00Z', due_at: null });
  await insert('tenant_calendar_holiday', { tenant_id: tenantId, holiday_date: '2026-12-21' });
  await reached(recalled, 'draft', { due_at: '2026-12-15T21:00:00Z' });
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

  it('dates a step that never had a date by the working calendar', async () => {
    expect(await dueOf(undated)).toBe('2026-12-22');
  });

  it('leaves a recalled draft without one', async () => {
    expect(await dueOf(recalled)).toBeNull();
  });

  it('puts row security back on what it lifted it from', async () => {
    const { rows } = await upgrade.admin.query<{ forced: boolean }>(
      `select relforcerowsecurity as forced from pg_class
        where relname in ('submittal_revisions', 'submittal_review_steps', 'grt_workflow_step',
                          'tenant_calendar', 'tenant_calendar_holiday')`,
    );
    expect(rows.map((row) => row.forced)).toEqual([true, true, true, true, true]);
  });
});

describe('who may give a revision its dates', () => {
  const set = (column: string, id: string) =>
    upgrade.admin.query(`update submittal_revisions set ${column} = '2027-01-04' where id = $1`, [
      id,
    ]);
  // By the trigger's own words: these rows would also break other checks of the table.
  const refused = { message: expect.stringMatching(/due date/) as string };

  it.each(['review_due_on', 'resubmission_due_on'])('gives a draft no %s', async (column) => {
    await expect(set(column, recalled)).rejects.toMatchObject(refused);
  });

  it.each(['review_due_on', 'resubmission_due_on'])(
    'takes no new revision that already has a %s',
    async (column) => {
      const row = { ...scope, id: randomUUID(), state: 'in_review', [column]: '2027-01-04' };
      await expect(insert('submittal_revisions', row, { triggers: true })).rejects.toMatchObject(
        refused,
      );
    },
  );

  it('lets the decision give the date to send again, once', async () => {
    await set('resubmission_due_on', sent);
    await expect(
      upgrade.admin.query(
        `update submittal_revisions set resubmission_due_on = '2027-01-05' where id = $1`,
        [sent],
      ),
    ).rejects.toMatchObject(refused);
  });
});
