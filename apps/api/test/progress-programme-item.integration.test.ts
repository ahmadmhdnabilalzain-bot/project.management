import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insertItem, insertRevision } from './support/progress-baseline.js';
import { type DemoHarness, packageNode, startProgressDemo } from './support/progress-demo.js';
import { PEOPLE } from './support/progress-scenario.js';

/** What the database accepts as programme dates and as the calendar they are locked with. */
let harness: DemoHarness;

beforeAll(async () => {
  harness = await startProgressDemo();
}, 120_000);

afterAll(async () => {
  await harness.stop();
});

let version = 10;
const draftBaseline = () => insertRevision(harness, (version += 1));
const facade = () => packageNode('wp-facade');

const update = (baseline: string, set: string) =>
  harness.postgres.adminPool.query(`update baseline_programme set ${set} where id = $1`, [
    baseline,
  ]);

const LOCKED = `locked_at = now(), locked_by = '${PEOPLE.manager.userId}'`;
const CALENDAR = `weekend_days = '{6,7}', days_off = '{}'`;

describe('programme dates', () => {
  it('are locked only with the calendar they are planned over', async () => {
    const baseline = await draftBaseline();
    await insertItem(harness, baseline, facade(), ['2026-03-02', '2026-03-13']);

    await expect(update(baseline, LOCKED)).rejects.toMatchObject({
      constraint: 'progress_baseline_calendar_missing',
    });
    await expect(update(baseline, `${LOCKED}, ${CALENDAR}`)).resolves.toMatchObject({
      rowCount: 1,
    });
  });

  it.each([
    ['1999-12-31', '2026-01-01'],
    ['2026-01-01', '2100-01-01'],
    ['-infinity', '2026-01-01'],
    ['2026-01-01', 'infinity'],
  ] as const)('lie in a sane range: %s to %s', async (start, finish) => {
    const baseline = await draftBaseline();

    await expect(insertItem(harness, baseline, facade(), [start, finish])).rejects.toMatchObject({
      constraint: 'baseline_programme_item_range',
    });
  });

  it('belong to a node of the project', async () => {
    const baseline = await draftBaseline();
    const nowhere = 'e0000000-0000-4000-8000-0000000000ff';

    await expect(
      insertItem(harness, baseline, nowhere, ['2026-01-01', '2026-02-01']),
    ).rejects.toMatchObject({ constraint: 'baseline_programme_item_node_fk' });
  });
});

describe('the stored calendar', () => {
  it.each([
    [`weekend_days = '{6,7}'`, 'baseline_programme_calendar_pair'],
    [`weekend_days = '{0}', days_off = '{}'`, 'baseline_programme_weekend'],
    [`weekend_days = '{1,2,3,4,5,6,7}', days_off = '{}'`, 'baseline_programme_weekend'],
    [`weekend_days = '{6}', days_off = '{infinity}'`, 'baseline_programme_days_off'],
    [`weekend_days = '{6}', days_off = '{NULL}'`, 'baseline_programme_days_off'],
  ])('is never stored broken: %s', async (set, constraint) => {
    const baseline = await draftBaseline();

    await expect(update(baseline, set)).rejects.toMatchObject({ constraint });
  });
});
