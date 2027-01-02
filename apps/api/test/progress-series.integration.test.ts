/**
 * The S-curve (M04-4a, design live-progress-report.md §3.4 and §9) over the demo tower: the read
 * model that the consumer keeps, the nightly reconcile, and `GET .../progress/s-curve`.
 */
import { progressSeriesSchema, type ProgressSeries } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seriesReconcileRun } from '../src/modules/progress/series/series-reconcile.js';
import { addDays, weekEndingOf } from '@pm/progress';
import { recordingLogger } from './events/support.js';
import {
  type DemoHarness,
  packageNode,
  startProgressDemo,
  TODAY,
} from './support/progress-demo.js';
import { deliverProgressEvents } from './support/series-delivery.js';
import { ORG, PEOPLE, TENANT } from './support/progress-scenario.js';

let harness: DemoHarness;

beforeAll(async () => {
  harness = await startProgressDemo();
}, 120_000);

afterAll(async () => {
  await harness.stop();
});

const series = async (scope?: string): Promise<ProgressSeries> => {
  const response = await harness.get('client', `s-curve${scope ? `?scope=${scope}` : ''}`);
  expect(response.statusCode, response.body).toBe(200);
  return progressSeriesSchema.strict().parse(response.json());
};

const pointOn = async (date: string) => (await series()).weeks.find((w) => w.weekEnding === date);

const overviewOn = async (date: string) =>
  (await harness.get('client', `overview?asOf=${date}`)).json<{
    claimedBp: number;
    plannedBp: number;
  }>();

const daysBefore = (days: number): string =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

const deliverEvents = () =>
  deliverProgressEvents({
    adminPool: harness.postgres.adminPool,
    database: harness.database,
  });

/** The scenario holds two tenants, and an installation one: the test names its own. */
async function reconcile(
  logger = recordingLogger(),
  { findTenant = () => Promise.resolve<string | undefined>(TENANT), now = () => new Date() } = {},
) {
  const run = seriesReconcileRun(harness.database, logger, { findTenant, now });
  let cursor: string | undefined;
  return run({
    signal: new AbortController().signal,
    state: {
      read: () => Promise.resolve(cursor),
      write: (value) => {
        cursor = value;
        return Promise.resolve();
      },
    },
  });
}

describe('the series of the demo tower', () => {
  it('ends the curve at today with the figures of the live overview, certified first', async () => {
    const response = await harness.get('client', 's-curve');
    const body = progressSeriesSchema.parse(response.json());

    expect(body).toMatchObject({
      scope: 'project',
      dataDate: TODAY,
      weightSetVersion: 1,
      baselineVersion: 1,
    });
    expect(body.weeks.find((week) => week.weekEnding === TODAY)).toMatchObject({
      certifiedBp: 5451,
      claimedBp: 5451,
      plannedBp: 6085,
      svPoints: -634,
    });
    expect(response.body.indexOf('"certifiedBp"')).toBeLessThan(
      response.body.indexOf('"claimedBp"'),
    );
    expect(body.computedAt).not.toBeNull();
  });

  it('series_runs_to_the_handover_week: weeks after today carry the plan only', async () => {
    const { weeks } = await series();

    const future = weeks.filter((week) => week.weekEnding > TODAY);
    expect(future.length).toBeGreaterThan(20);
    expect(future.every((week) => week.claimedBp === null && week.certifiedBp === null)).toBe(true);
    expect(weeks.at(-1)).toMatchObject({ plannedBp: 10_000 });
    expect(weeks.map((week) => week.weekEnding)).toEqual(
      [...weeks.map((week) => week.weekEnding)].sort(),
    );
  });

  it('a past week holds what the overview says for that date', async () => {
    const { weeks } = await series();
    const past = weeks.filter((week) => week.weekEnding < TODAY).filter((_, i) => i % 13 === 0);

    expect(past.length).toBeGreaterThan(3);
    for (const week of past) {
      const live = await overviewOn(week.weekEnding);
      expect([week.claimedBp, week.plannedBp]).toEqual([live.claimedBp, live.plannedBp]);
    }
  });
});

describe('after an upgrade, before the series is built', () => {
  const dropRows = () =>
    harness.postgres.adminPool.query('delete from progress_series_leaf where tenant_id = $1', [
      TENANT,
    ]);
  const rowCount = async (): Promise<number> =>
    (await harness.postgres.adminPool.query('select 1 from progress_series_leaf')).rowCount ?? 0;

  it('reads the claims that are there from the ledger, never a zero, and writes nothing', async () => {
    const built = await series();

    await dropRows();
    const unbuilt = await series();

    expect(unbuilt.weeks).toEqual(built.weeks);
    expect(unbuilt.computedAt).not.toBeNull();
    await expect(rowCount()).resolves.toBe(0);

    await reconcile();
  });
});

describe('the read model follows the ledger', () => {
  const claimOn = async (asOfDate: string, manualBp: number) => {
    const response = await harness.claim('manager', {
      wbsNodeId: packageNode('wp-superstructure'),
      asOfDate,
      manualBp,
      correctionReason: 'Recounted on site.',
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ id: string }>().id;
  };

  it('series_after_backdated_entry_matches_full_rebuild', async () => {
    const early = daysBefore(100);
    const before = await pointOn(weekEndingOf(early));

    await claimOn(early, 4000);
    await deliverEvents();

    const after = await pointOn(weekEndingOf(early));
    expect(after?.claimedBp).toBeGreaterThan(before?.claimedBp ?? 0);
    expect(after?.certifiedBp).toBe(before?.certifiedBp);
    await expect(overviewOn(weekEndingOf(early))).resolves.toMatchObject({
      claimedBp: after?.claimedBp,
    });
    const counts = await reconcile();
    expect(counts).toMatchObject({ drift: 0, built: 0, failed: 0 });
    expect(counts).not.toMatchObject({ leaves: 0 });
  });

  it('batch_replay_is_idempotent_on_event_id', async () => {
    const before = await series();

    // The events of the test above were applied; delivering them all again changes nothing.
    const outcomes = await deliverEvents();

    expect(new Set(outcomes)).toEqual(new Set(['duplicate']));
    await expect(series()).resolves.toMatchObject({ weeks: before.weeks });
  });

  it('a certification moves the certified figure from the week it was given', async () => {
    const entryId = await claimOn(TODAY, 10_000);
    await deliverEvents();
    const claimedOnly = await pointOn(TODAY);
    const decision = await harness.decide('wholeResident', entryId, { status: 'accepted' });
    expect(decision.statusCode, decision.body).toBe(201);
    await deliverEvents();

    const now = await pointOn(TODAY);

    expect(now?.certifiedBp).toBeGreaterThan(claimedOnly?.certifiedBp ?? 0);
    const lastWeek = await pointOn(weekEndingOf(daysBefore(14)));
    expect(lastWeek?.certifiedBp).toBe(0);
  });

  it('a change of weights is read without a rebuild', async () => {
    const before = await pointOn(TODAY);
    // An active set is frozen; the test stands in for activating a second one.
    const admin = await harness.postgres.adminPool.connect();
    try {
      await admin.query('set session_replication_role = replica');
      await admin.query(
        `update progress_weight set nano = case when wbs_node_id = $1 then 1000000000 else 0 end`,
        [packageNode('wp-superstructure')],
      );
    } finally {
      await admin.query('reset session_replication_role');
      admin.release();
    }

    const after = await pointOn(TODAY);

    expect(before?.claimedBp).not.toBe(10_000);
    expect(after?.claimedBp).toBe(10_000);
  });

  it('certified on a past date counts only the decisions taken by the end of that day', async () => {
    // A Friday some weeks back; the consultant decides at 01:00 on the Saturday, Dubai time.
    const friday = weekEndingOf(daysBefore(49));
    const saturday = addDays(friday, 1);
    const entryId = await claimOn(addDays(friday, -2), 4500);
    const certifiedOn = async (date: string) =>
      (await harness.get('client', `overview?asOf=${date}`)).json<{ certifiedBp: number }>()
        .certifiedBp;
    const before = await certifiedOn(friday);
    await harness.postgres.adminPool.query(
      `insert into progress_verification
         (id, tenant_id, project_id, entry_id, wbs_node_id, status, verified_ppm, verified_by,
          verified_by_org_id, verified_at)
       select gen_random_uuid(), tenant_id, project_id, id, wbs_node_id, 'accepted', 450000,
              $2, $3, $4
         from progress_entry where id = $1`,
      [entryId, PEOPLE.resident.userId, ORG.consultant, `${friday}T21:00:00Z`],
    );
    await reconcile();

    await expect(certifiedOn(friday)).resolves.toBe(before);
    await expect(certifiedOn(saturday)).resolves.toBeGreaterThan(before);
    expect((await pointOn(friday))?.certifiedBp).toBe(before);
    const nextFriday = addDays(friday, 7);
    expect((await pointOn(nextFriday))?.certifiedBp).toBe(await certifiedOn(nextFriday));
  });
});

describe('the nightly reconcile', () => {
  it('repairs a row that no longer matches the ledger and says so', async () => {
    await harness.postgres.adminPool.query(
      `update progress_series_leaf
          set claimed_ppm = array[1], claimed_weeks = array['2026-01-02']::date[],
              computed_at = now() + interval '1 hour'
        where wbs_node_id = $1`,
      [packageNode('wp-blockwork')],
    );
    const logger = recordingLogger();

    await expect(reconcile(logger)).resolves.toMatchObject({ drift: 1 });

    expect(logger.lines.join('\n')).toContain('PROGRESS_READMODEL_DRIFT');
    await expect(reconcile()).resolves.toMatchObject({ drift: 0 });
  });

  it('does nothing and says so where there is no single tenant', async () => {
    const logger = recordingLogger();

    const counts = await reconcile(logger, {
      findTenant: () => Promise.resolve(undefined),
    });

    expect(counts).toMatchObject({ projects: 0, leaves: 0 });
    expect(logger.lines.join('\n')).toContain('no single tenant');
  });

  it('stops between two activities when told to, and goes on from there', async () => {
    const whole = await reconcile();
    const run = seriesReconcileRun(harness.database, recordingLogger(), {
      findTenant: () => Promise.resolve(TENANT),
    });
    let cursor: string | undefined;
    const state = {
      read: () => Promise.resolve(cursor),
      write: (value: string | undefined) => {
        cursor = value;
        return Promise.resolve();
      },
    };
    let looks = 0;
    const signal = {
      get aborted() {
        looks += 1;
        return looks > 5;
      },
    } as AbortSignal;

    const first = await run({ signal, state });
    const second = await run({ signal: new AbortController().signal, state });

    const leaves = (counts: unknown) => (counts as { leaves: number }).leaves;
    expect(leaves(first)).toBeGreaterThan(0);
    expect(leaves(first)).toBeLessThan(leaves(whole));
    expect(leaves(first) + leaves(second)).toBe(leaves(whole));
    expect(cursor).toBeUndefined();
  });

  it('builds a row that is missing without calling it drift', async () => {
    await harness.postgres.adminPool.query(
      'delete from progress_series_leaf where wbs_node_id = $1',
      [packageNode('wp-blockwork')],
    );

    await expect(reconcile()).resolves.toMatchObject({ built: 1, drift: 0, failed: 0 });
  });

  it('leaves a change that the consumer has still to apply out of the drift, for an hour', async () => {
    const leaveBehind = () =>
      harness.postgres.adminPool.query(
        `update progress_series_leaf set claimed_ppm = '{}', claimed_weeks = '{}',
                computed_at = '2000-01-01' where wbs_node_id = $1`,
        [packageNode('wp-blockwork')],
      );

    await leaveBehind();
    await expect(reconcile()).resolves.toMatchObject({ drift: 0, failed: 0 });

    await leaveBehind();
    const inTwoHours = () => new Date(Date.now() + 2 * 3_600_000);
    await expect(reconcile(recordingLogger(), { now: inTwoHours })).resolves.toMatchObject({
      drift: 1,
    });
  });
});

describe('who sees which curve', () => {
  const ownPackage = 'WP-MEP-FIRST-FIX';

  it('refuses the whole project to a company that owns one package, and gives it that one', async () => {
    const whole = await harness.get('secondManager', 's-curve');
    const other = await harness.get('secondManager', 's-curve?scope=WP-BLOCKWORK');
    const own = await harness.get('secondManager', `s-curve?scope=${ownPackage}`);

    // A refused read answers as a missing one.
    expect(whole.statusCode, whole.body).toBe(404);
    expect(other.statusCode, other.body).toBe(404);
    expect(own.statusCode, own.body).toBe(200);
    expect(progressSeriesSchema.parse(own.json()).scope).toBe(ownPackage);
  });

  it.each(['client', 'wholeResident'] as const)('gives the %s the whole project', async (who) => {
    const response = await harness.get(who, 's-curve');

    expect(response.statusCode, response.body).toBe(200);
  });

  it('query_scope_unknown_returns_not_found', async () => {
    const response = await harness.get('client', 's-curve?scope=NO-SUCH');

    expect(response.statusCode, response.body).toBe(404);
  });
});
