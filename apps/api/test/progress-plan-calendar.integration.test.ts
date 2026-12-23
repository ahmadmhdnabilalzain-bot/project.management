import { reportedBp } from '@pm/progress';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEMO_PACKAGES } from '../src/modules/progress/demo-seed.js';
import { WorkingCalendar } from '../src/platform/calendar/index.js';
import {
  addHoliday,
  insertItem,
  insertRevision,
  lockAsProvisioning,
} from './support/progress-baseline.js';
import {
  type DemoHarness,
  packageNode,
  startProgressDemo,
  TODAY,
} from './support/progress-demo.js';
import { TENANT } from './support/progress-scenario.js';

/**
 * The linear plan of a locked baseline: its arithmetic, what it costs to read, and the calendar it
 * is read with.
 */
const DAY_MS = 86_400_000;
const shift = (date: string, days: number): string =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

/** No two packages share a start or a finish; one is over and one has not started. */
const PLANS = DEMO_PACKAGES.map((item, index) => {
  const start = index === 8 ? shift(TODAY, 20) : shift(TODAY, -40 - 23 * index);
  const finish = index === 0 ? shift(TODAY, -5) : shift(TODAY, 30 + 37 * index);
  return { ...item, start, finish };
});
const HOLIDAYS = [-30, -29, -3, 25].map((offset) => shift(TODAY, offset));
const FIRST = PLANS.map((plan) => plan.start).sort()[0] ?? '';
const LAST =
  PLANS.map((plan) => plan.finish)
    .sort()
    .at(-1) ?? '';

/** The reference arithmetic: walk every day of every activity (design §3.3 rule 2). */
function referencePpm(start: string, finish: string, asOf: string): number {
  if (asOf < start) return 0;
  if (asOf >= finish) return 1_000_000;
  const workingDays = (to: string): number => {
    let count = 0;
    for (let day = start; day <= to; day = shift(day, 1)) {
      const weekday = new Date(Date.parse(day)).getUTCDay();
      if (weekday !== 0 && weekday !== 6 && !HOLIDAYS.includes(day)) count += 1;
    }
    return count;
  };
  return Math.floor(
    (2 * workingDays(asOf) * 1_000_000 + workingDays(finish)) / (2 * workingDays(finish)),
  );
}

const referenceBp = (asOf: string) =>
  Object.fromEntries(
    PLANS.map((plan) => [
      packageNode(plan.key),
      reportedBp(referencePpm(plan.start, plan.finish, asOf)),
    ]),
  );

interface Planned {
  wbsNodeId: string;
  plannedBp: number | null;
}

let harness: DemoHarness;
let baselineId: string;

const admin = <T extends object>(text: string) => harness.postgres.adminPool.query<T>(text);
const byNode = (rows: Planned[]) =>
  Object.fromEntries(rows.map((row) => [row.wbsNodeId, row.plannedBp]));
const overview = async (query = '') =>
  (await harness.get('client', `overview${query}`)).json<{ packages: Planned[] }>();
const nodePage = async () => (await harness.get('client', 'nodes')).json<{ data: Planned[] }>();

/** How many days one request asks the calendar about. */
async function steps(request: () => Promise<unknown>): Promise<number> {
  const asked = vi.spyOn(WorkingCalendar.prototype, 'isWorkingDay');
  try {
    await request();
    return asked.mock.calls.length;
  } finally {
    asked.mockRestore();
  }
}

beforeAll(async () => {
  harness = await startProgressDemo();
  baselineId = await insertRevision(harness, 3);
  for (const plan of PLANS) {
    await insertItem(harness, baselineId, packageNode(plan.key), [plan.start, plan.finish]);
  }
  for (const holiday of [...HOLIDAYS, shift(FIRST, -1), shift(LAST, 1)]) {
    await addHoliday(harness, holiday);
  }
  await lockAsProvisioning(harness, baselineId);
}, 120_000);

afterAll(async () => {
  await harness.stop();
});

describe('the cost of the linear plan', () => {
  const days = (Date.parse(LAST) - Date.parse(FIRST)) / DAY_MS + 1;

  it('walks the range once for the overview, not once per activity', async () => {
    await expect(steps(() => overview())).resolves.toBe(days);
  });

  it('walks the range once for the node page', async () => {
    await expect(steps(() => nodePage())).resolves.toBe(days);
  });
});

describe('the figures', () => {
  it.each([-200, -41, -40, -30, -3, 0, 20, 27, 90, 400])(
    'equal the walk of each activity, %i days from today',
    async (offset) => {
      // The overview reads no later date than today.
      const asOf = shift(TODAY, Math.min(offset, 0));
      expect(byNode((await overview(`?asOf=${asOf}`)).packages)).toEqual(referenceBp(asOf));
    },
  );

  it('equal it on the node page', async () => {
    expect(byNode((await nodePage()).data)).toEqual(referenceBp(TODAY));
  });
});

describe('the stored calendar', () => {
  const stored = async () =>
    (
      await admin<{ weekend: number[]; days: string[] }>(
        `select weekend_days as weekend, days_off::text[] as days from baseline_programme
         where id = '${baselineId}'`,
      )
    ).rows[0];

  it('holds the weekend and the days off inside the range of the baseline', async () => {
    await expect(stored()).resolves.toEqual({ weekend: [6, 7], days: HOLIDAYS });
  });

  it('keeps the plan where it was when the calendar changes after the lock', async () => {
    const before = byNode((await overview()).packages);
    await addHoliday(harness, shift(TODAY, -10));
    await addHoliday(harness, shift(TODAY, -11));
    await admin(
      `insert into tenant_calendar (tenant_id, weekend_days) values ('${TENANT}', '{5}')
       on conflict (tenant_id) do update set weekend_days = excluded.weekend_days`,
    );

    expect(byNode((await overview()).packages)).toEqual(before);
    expect(byNode((await nodePage()).data)).toEqual(before);
  });

  it('takes the changed calendar into the next baseline', async () => {
    const next = await insertRevision(harness, 4);
    await insertItem(harness, next, packageNode('wp-facade'), [FIRST, LAST]);
    // Monday 2 to Friday 13 March 2026, with no holiday in it.
    await insertItem(harness, next, packageNode('wp-blockwork'), ['2026-03-02', '2026-03-13']);
    await lockAsProvisioning(harness, next);

    const result = await admin<{ weekend: number[]; days: string[] }>(
      `select weekend_days as weekend, days_off::text[] as days from baseline_programme
       where id = '${next}'`,
    );
    expect(result.rows[0]?.weekend).toEqual([5]);
    expect(result.rows[0]?.days).toContain(shift(TODAY, -10));
    // Fridays off instead: six of ten working days by Sunday 8, where the old week had five of ten.
    const planned = byNode((await overview('?asOf=2026-03-08')).packages);
    expect(planned[packageNode('wp-blockwork')]).toBe(6000);
  });

  it('is not stored over a baseline that is already locked', async () => {
    await expect(lockAsProvisioning(harness, baselineId)).rejects.toThrow('not an unlocked');
  });
});
