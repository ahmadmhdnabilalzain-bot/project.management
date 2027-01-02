import { describe, expect, it } from 'vitest';
import { buildChart } from './chart.js';
import { closePeriod, closeYear, post, reopenPeriod, reverse, type Ledger } from './ledger.js';
import { nextMonth } from './periods.js';
import { balanceSheet, profitAndLoss, trialBalance } from './reports.js';
import { ACCOUNTS, books, cr, draft, dr } from './test-books.js';

const about = { preparedBy: 'amal', postedBy: 'badr' };
const sale = (date: string, amount: bigint) =>
  draft(date, [dr('1000', amount), cr('4000', amount)]);
const cost = (date: string, amount: bigint) =>
  draft(date, [dr('5000', amount, { project: 'tower' }), cr('1000', amount)]);

const year = (): Ledger =>
  [sale('2026-03-01', 900n), cost('2026-07-01', 250n), sale('2027-01-05', 40n)].reduce(
    (ledger, one) => post(ledger, one, 'badr').ledger,
    books(),
  );

const closeThrough = (ledger: Ledger, last: string): Ledger => {
  let next = ledger;
  for (let month = '2026-01'; month <= last; month = nextMonth(month)) {
    next = closePeriod(next, month);
  }
  return next;
};

describe('the year end', () => {
  it('moves the result into retained earnings, and the year still shows it', () => {
    const { ledger, entry } = closeYear(year(), '2026-12', about);
    expect(entry).toMatchObject({ date: '2026-12-31', month: '2026-12', closing: true });
    expect(trialBalance(ledger, '2026-12').rows.map((row) => row.account)).toEqual([
      '1000',
      '3100',
    ]);
    expect(profitAndLoss(ledger, '2026-01', '2026-12').result).toBe(650n);
    expect(balanceSheet(ledger, '2026-12')).toMatchObject({
      equity: 650n,
      resultNotYetClosed: 0n,
    });
    expect(balanceSheet(ledger, '2027-01').resultNotYetClosed).toBe(40n);
  });

  it('closes a loss as well', () => {
    const lost = post(books(), cost('2026-07-01', 250n), 'badr').ledger;
    const { ledger } = closeYear(lost, '2026-12', about);
    expect(balanceSheet(ledger, '2026-12').equity).toBe(-250n);
  });

  it('is refused off the year end, in a closed month, twice or by one person', () => {
    expect(() => closeYear(year(), '2026-11', about)).toThrow('NOT_A_YEAR_END');
    expect(() => closeYear(closeThrough(year(), '2026-12'), '2026-12', about)).toThrow(
      'MONTH_CLOSED',
    );
    const done = closeYear(year(), '2026-12', about).ledger;
    expect(() => closeYear(done, '2026-12', about)).toThrow('NOTHING_TO_CLOSE');
    expect(() => closeYear(year(), '2026-12', { preparedBy: 'a', postedBy: 'a' })).toThrow(
      'SAME_PERSON',
    );
  });

  it('can be reversed and done again, without touching the result shown', () => {
    const done = closeYear(year(), '2026-12', about).ledger;
    const undone = reverse(done, 4, { date: '2026-12-31', reason: 'a late cost', ...about });
    expect(undone.entry.closing).toBe(true);
    expect(profitAndLoss(undone.ledger, '2026-01', '2026-12').result).toBe(650n);
    const again = post(undone.ledger, cost('2026-12-30', 50n), 'badr').ledger;
    const redone = closeYear(again, '2026-12', about).ledger;
    expect(balanceSheet(redone, '2026-12').equity).toBe(600n);
  });

  it('is refused once a later year is closed, which already took this one with it', () => {
    const later = closeYear(year(), '2027-12', about).ledger;
    expect(() => closeYear(later, '2026-12', about)).toThrow('A_LATER_YEAR_IS_CLOSED');
    const undone = reverse(later, 4, { date: '2027-12-31', reason: 'order', ...about }).ledger;
    expect(closeYear(undone, '2026-12', about).entry.month).toBe('2026-12');
  });

  it('takes from its caller the two people and nothing else', () => {
    const smuggled = { ...about, reverses: 1, source: { type: 't', id: 'i' } };
    const { entry } = closeYear(year(), '2026-12', smuggled);
    expect(entry).not.toHaveProperty('reverses');
    expect(entry).not.toHaveProperty('source');
    expect(() => closeYear(year(), '2026-12', { preparedBy: ' ', postedBy: 'b' })).toThrow(
      'PERSON_REQUIRED',
    );
  });

  it('is not taken back while a later year stands closed on it', () => {
    const first = closeYear(year(), '2026-12', about);
    const second = closeYear(first.ledger, '2027-12', about);
    const back = { ...about, date: '2026-12-31', reason: 'x' };
    expect(() => reverse(second.ledger, first.entry.number, back)).toThrow(
      'A_LATER_YEAR_IS_CLOSED',
    );
    const undone = reverse(second.ledger, second.entry.number, { ...back, date: '2027-12-31' });
    expect(reverse(undone.ledger, first.entry.number, back).entry.closing).toBe(true);
  });

  it('is taken back in its own month only, so a closed month is reopened first', () => {
    const { ledger, entry } = closeYear(year(), '2026-12', about);
    const late = { ...about, date: '2027-01-15', reason: 'x' };
    expect(() => reverse(ledger, entry.number, late)).toThrow('YEAR_END_MONTH_ONLY');
    const closed = closeThrough(ledger, '2026-12');
    const inside = { ...about, date: '2026-12-31', reason: 'x' };
    expect(() => reverse(closed, entry.number, inside)).toThrow('YEAR_END_MONTH_ONLY');
    const open = reopenPeriod(closed, '2026-12', 'an audit adjustment');
    expect(reverse(open, entry.number, inside).entry.month).toBe('2026-12');
  });

  it('puts no line on a closed retained earnings account', () => {
    const chart = buildChart(
      ACCOUNTS.map((one) => (one.code === '3100' ? { ...one, closed: true } : one)),
    );
    expect(() => closeYear({ ...year(), chart }, '2026-12', about)).toThrow(
      'RETAINED_EARNINGS_CLOSED',
    );
  });
});
