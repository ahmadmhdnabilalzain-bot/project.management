/**
 * The demo is opened on other days than the one its data was written. The dates of the contracts
 * stay; the days to them go down by one a day; nothing closed is called today.
 */
import register from 'demo-seed:03-documents-submittals-rfis.yaml';
import operations from 'demo-seed:04-operations.yaml';
import decisions from 'demo-seed:19-provisional-decisions.yaml';
import money from './money/data/shared.yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contractDay, dayFrom, resolveSeed, uaeToday } from './seed';
import { tiles } from './site/tile';
import { onWorkingDays } from './working-days';

const COMPLETION = '2027-10-09';
const VIEWER = {
  side: 'client',
  companyId: 'dev-cedar-plateau',
  partyType: 'developer',
} as const;

interface Contracts {
  readonly contracts: readonly {
    readonly id: string;
    readonly start_date: string;
    readonly end_date: string;
  }[];
}

const CLOCKS = [
  '2026-12-24T09:00:00+04:00',
  '2026-12-24T20:00:00+04:00',
  '2026-12-25T09:00:00+04:00',
  '2026-12-28T09:00:00+04:00',
  '2027-01-03T09:00:00+04:00',
  '2027-01-20T09:00:00+04:00',
];

describe.each(CLOCKS)('opened on %s', (clock) => {
  afterEach(() => vi.useRealTimers());

  const open = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(clock));
    return uaeToday();
  };

  it('ends_the_main_contract_on_the_same_day_which_is_not_a_sunday', () => {
    const today = open();
    const { contracts } = resolveSeed(money, today, String) as Contracts;
    const main = contracts.find((contract) => contract.id === 'con-main');

    expect(main?.end_date).toBe(COMPLETION);
    expect(main?.start_date).toBe(dayFrom('2026-12-23', -400));
    expect(new Date(`${COMPLETION}T12:00:00Z`).getUTCDay()).not.toBe(0);
  });

  it('counts_down_to_that_day_on_home', async () => {
    const today = open();
    const data = await tiles.find((tile) => tile.id === 'completion')?.load(VIEWER);

    expect(data?.value).toBe(contractDay(290, today));
    expect(dayFrom(today, Number(data?.value))).toBe(COMPLETION);
    expect(data?.line?.en).toBe('9 October 2027');
  });

  it('calls_no_closed_day_today_for_the_workers_on_site', async () => {
    const today = open();
    const data = await tiles.find((tile) => tile.id === 'report')?.load(VIEWER);
    const isClosed = new Date(`${today}T12:00:00Z`).getUTCDay() === 0 || today.endsWith('-01-01');

    expect(data?.title.en).toBe(isClosed ? 'Workers, last working day' : 'Workers on site today');
  });

  it('keeps_what_is_late_in_the_past_and_what_is_to_come_ahead', () => {
    const today = open();
    for (const file of [register, decisions, operations]) {
      for (const [before, after] of days(file, onWorkingDays(file, today, 'office'))) {
        expect(Math.sign(after) === Math.sign(before) || before === 0 || after === 0).toBe(true);
      }
    }
  });
});

/** Each `*_day` of a file as written and as moved. */
function days(written: unknown, moved: unknown, key = ''): (readonly [number, number])[] {
  if (typeof written === 'number') {
    return /(^|_)day$/.test(key) ? [[written, moved as number]] : [];
  }
  if (typeof written !== 'object' || written === null) return [];
  return Object.entries(written).flatMap(([name, value]) =>
    days(value, (moved as Record<string, unknown>)[name], name),
  );
}
