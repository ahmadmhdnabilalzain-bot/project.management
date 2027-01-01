import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DemoHarness, packageNode, startProgressDemo } from './support/progress-demo.js';
import { PEOPLE, PROJECT, TENANT } from './support/progress-scenario.js';

/** What the database itself guarantees about a baseline and its planned curves. */
let harness: DemoHarness;

beforeAll(async () => {
  harness = await startProgressDemo();
}, 120_000);

afterAll(async () => {
  await harness.stop();
});

const admin = (text: string, values: unknown[] = []) =>
  harness.postgres.adminPool.query(text, values);

let version = 10;

/** A new unlocked revision of the demo baseline. */
async function draftBaseline(): Promise<string> {
  version += 1;
  const result = await admin(
    `insert into baseline_programme (tenant_id, project_id, kind, version_no, weight_set_id)
     select tenant_id, project_id, 'revised', $1, weight_set_id from baseline_programme
     where version_no = 1 returning id`,
    [version],
  );
  return (result.rows[0] as { id: string }).id;
}

const INSERT_POINT = `insert into planned_curve_override
  (tenant_id, project_id, baseline_id, wbs_node_id, point_date, planned_ppm)
  values ('${TENANT}', '${PROJECT}', $1, '${packageNode('wp-facade')}', $2, $3)`;

const LOCK = `update baseline_programme set locked_at = now(),
  locked_by = '${PEOPLE.manager.userId}', weekend_days = '{6,7}', days_off = '{}' where id = $1`;

/** A lock that stores no calendar. */
const BARE_LOCK = `update baseline_programme set locked_at = now(),
  locked_by = '${PEOPLE.manager.userId}' where id = $1`;

/** Resolves once the connection is waiting for a lock, or its statement has ended. */
async function blockedOrDone(client: pg.Client, running: Promise<unknown>): Promise<string> {
  const { processID } = client as unknown as { processID: number };
  const statement = { done: false };
  const ended = () => {
    statement.done = true;
  };
  void running.then(ended, ended);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const state = await admin(
      `select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'`,
      [processID],
    );
    if (state.rowCount === 1) return 'blocked';
    if (statement.done) return 'done';
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('The statement neither blocked nor ended.');
}

/** Two open transactions; both are rolled back if the test leaves them open. */
async function twoSessions(
  run: (first: pg.Client, second: pg.Client) => Promise<void>,
): Promise<void> {
  // Connections of their own: the harness pool is too small to lend two and still be polled.
  const connect = async () => {
    const client = new pg.Client(harness.postgres.adminPool.options);
    await client.connect();
    return client;
  };
  const first = await connect();
  const second = await connect();
  try {
    await first.query('begin');
    await second.query('begin');
    await run(first, second);
  } finally {
    await first.query('rollback');
    await second.query('rollback');
    await first.end();
    await second.end();
  }
}

/** One leaf's dates, for the baseline `$1`. */
const INSERT_ITEM = `
  insert into baseline_programme_item
    (tenant_id, project_id, baseline_id, wbs_node_id, planned_start, planned_finish,
     planned_working_days)
  select tenant_id, project_id, id, '${packageNode('wp-facade')}', date '2026-03-02',
         date '2026-03-13', 10
  from baseline_programme where id = $1`;

describe('two writers at once', () => {
  it('holds a point back until the lock commits, then refuses it', async () => {
    const baseline = await draftBaseline();
    await twoSessions(async (locker, writer) => {
      await locker.query(LOCK, [baseline]);
      const insert = writer.query(INSERT_POINT, [baseline, '2026-01-01', 0]);
      const refused = expect(insert).rejects.toMatchObject({
        constraint: 'progress_baseline_locked',
      });
      await expect(blockedOrDone(writer, insert)).resolves.toBe('blocked');
      await locker.query('commit');
      await refused;
    });
  });

  it('holds the lock back until a point being written is committed', async () => {
    const baseline = await draftBaseline();
    await twoSessions(async (writer, locker) => {
      await writer.query(INSERT_POINT, [baseline, '2026-01-01', 0]);
      const lock = locker.query(LOCK, [baseline]);
      await expect(blockedOrDone(locker, lock)).resolves.toBe('blocked');
      await writer.query('commit');
      await lock;
      await locker.query('commit');
    });
  });

  it('holds a programme item back until the lock commits, then refuses it', async () => {
    const baseline = await draftBaseline();
    await twoSessions(async (locker, writer) => {
      await locker.query(LOCK, [baseline]);
      const insert = writer.query(INSERT_ITEM, [baseline]);
      const refused = expect(insert).rejects.toMatchObject({
        constraint: 'progress_baseline_locked',
      });
      await expect(blockedOrDone(writer, insert)).resolves.toBe('blocked');
      await locker.query('commit');
      await refused;
    });
  });

  it('holds a lock without a calendar back until an item is committed, then refuses it', async () => {
    const baseline = await draftBaseline();
    await twoSessions(async (writer, locker) => {
      await writer.query(INSERT_ITEM, [baseline]);
      const lock = locker.query(BARE_LOCK, [baseline]);
      const refused = expect(lock).rejects.toMatchObject({
        constraint: 'progress_baseline_calendar_missing',
      });
      await expect(blockedOrDone(locker, lock)).resolves.toBe('blocked');
      await writer.query('commit');
      await refused;
    });
  });

  it('never stores a falling curve out of two points that are each fine alone', async () => {
    const baseline = await draftBaseline();
    await twoSessions(async (first, second) => {
      await first.query('set constraints all immediate');
      await second.query('set constraints all immediate');
      await first.query(INSERT_POINT, [baseline, '2026-01-01', 500_000]);
      const insert = second.query(INSERT_POINT, [baseline, '2026-02-01', 400_000]);
      const refused = expect(insert).rejects.toMatchObject({
        constraint: 'progress_planned_curve_falls',
      });
      await expect(blockedOrDone(second, insert)).resolves.toBe('blocked');
      await first.query('commit');
      await refused;
    });
  });

  it('holds back a point moved into a baseline that is being locked', async () => {
    const source = await draftBaseline();
    const target = await draftBaseline();
    await admin(INSERT_POINT, [source, '2026-01-01', 0]);
    await twoSessions(async (locker, mover) => {
      await locker.query(LOCK, [target]);
      const move = mover.query(
        'update planned_curve_override set baseline_id = $2 where baseline_id = $1',
        [source, target],
      );
      const refused = expect(move).rejects.toMatchObject({
        constraint: 'progress_baseline_locked',
      });
      await expect(blockedOrDone(mover, move)).resolves.toBe('blocked');
      await locker.query('commit');
      await refused;
    });
  });

  it('refuses a writer above read committed, which would not see the others', async () => {
    const baseline = await draftBaseline();
    await twoSessions(async (writer) => {
      await writer.query('rollback; begin isolation level repeatable read');
      await expect(writer.query(INSERT_POINT, [baseline, '2026-01-01', 0])).rejects.toMatchObject({
        constraint: 'progress_baseline_isolation',
      });
    });
  });
});

describe('the locked baseline', () => {
  const locked = { constraint: 'progress_baseline_locked' };

  it.each([
    'update baseline_programme set version_no = 2 where version_no = 1',
    'delete from baseline_programme where version_no = 1',
    `update planned_curve_override set planned_ppm = 0
     where baseline_id = (select id from baseline_programme where version_no = 1)`,
    `delete from planned_curve_override
     where baseline_id = (select id from baseline_programme where version_no = 1)`,
    `insert into planned_curve_override
     select tenant_id, project_id, baseline_id, wbs_node_id, date '2001-01-01', 0
     from planned_curve_override
     where baseline_id = (select id from baseline_programme where version_no = 1) limit 1`,
    `update baseline_programme set weekend_days = '{5}', days_off = '{}' where version_no = 1`,
    `update baseline_programme set days_off = '{2026-03-04}' where version_no = 1`,
  ])('is frozen: %s', async (statement) => {
    await expect(admin(statement)).rejects.toMatchObject(locked);
  });

  it.each(['planned_curve_override', 'baseline_programme_item', 'baseline_programme cascade'])(
    'cannot be truncated: %s',
    async (table) => {
      await expect(admin(`truncate ${table}`)).rejects.toMatchObject({
        constraint: 'progress_append_only',
      });
    },
  );

  it('keeps its points when an update moves them to a draft', async () => {
    const draft = await draftBaseline();

    await expect(
      admin(
        `update planned_curve_override set baseline_id = $1
         where baseline_id = (select id from baseline_programme where version_no = 1)`,
        [draft],
      ),
    ).rejects.toMatchObject(locked);
  });

  it.each([-1, 1_000_001])('refuses a planned value outside 0 to 100 %%: %i ppm', async (ppm) => {
    const draft = await draftBaseline();

    await expect(admin(INSERT_POINT, [draft, '2026-01-01', ppm])).rejects.toMatchObject({
      constraint: 'planned_curve_override_ppm',
    });
  });

  it('is the only locked original of its project', async () => {
    await expect(
      admin(`insert into baseline_programme
               (tenant_id, project_id, kind, version_no, weight_set_id, locked_at, locked_by)
             select tenant_id, project_id, kind, 99, weight_set_id, locked_at, locked_by
             from baseline_programme where version_no = 1`),
    ).rejects.toMatchObject({ constraint: 'baseline_programme_one_original_uq' });
  });

  it('is locked by a person of the tenant', async () => {
    const baseline = await draftBaseline();

    await expect(
      admin(
        `update baseline_programme set locked_at = now(), locked_by = gen_random_uuid()
         where id = $1`,
        [baseline],
      ),
    ).rejects.toMatchObject({ constraint: 'baseline_programme_locked_by_fk' });
  });

  it.each(['insert', 'update'])('refuses a planned curve that falls on %s', async (operation) => {
    const baseline = await draftBaseline();
    await admin(INSERT_POINT, [baseline, '2026-01-01', 500_000]);
    const falling =
      operation === 'insert'
        ? admin(INSERT_POINT, [baseline, '2026-02-01', 400_000])
        : admin(INSERT_POINT, [baseline, '2026-02-01', 600_000]).then(() =>
            admin(
              `update planned_curve_override set planned_ppm = 400000
               where baseline_id = $1 and point_date = '2026-02-01'`,
              [baseline],
            ),
          );

    await expect(falling).rejects.toMatchObject({ constraint: 'progress_planned_curve_falls' });
  });
});

describe('the runtime role', () => {
  it.each(['planned_curve_override'])('cannot write %s', async (table) => {
    const write = harness.database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
      tx.execute(sql.raw(`insert into ${table} default values`)),
    );

    // Row level security answers with the same SQLSTATE, so the message tells them apart.
    await expect(write).rejects.toMatchObject({
      cause: { message: `permission denied for table ${table}` },
    });
  });

  it.each([
    ['baseline_programme_item', 'update baseline_programme_item set planned_start = now()'],
    ['baseline_programme_item', 'delete from baseline_programme_item'],
    ['baseline_programme', 'delete from baseline_programme'],
    ['baseline_programme', 'update baseline_programme set version_no = 7'],
  ])('cannot change %s: %s', async (table, statement) => {
    const write = harness.database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
      tx.execute(sql.raw(statement)),
    );

    await expect(write).rejects.toMatchObject({
      cause: { message: `permission denied for table ${table}` },
    });
  });

  // The role locks a draft (M04-3a part 5); what is locked stays frozen for it too.
  it.each([`update baseline_programme set days_off = '{}'`])(
    'changes no locked baseline: %s',
    async (statement) => {
      const write = harness.database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
        tx.execute(sql.raw(statement)),
      );

      await expect(write).rejects.toMatchObject({
        cause: { constraint: 'progress_baseline_locked' },
      });
    },
  );
});
