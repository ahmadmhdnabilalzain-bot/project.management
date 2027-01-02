import { describe, expect, it } from 'vitest';
import { buildChart } from './chart.js';
import type { Line } from './entry.js';
import type { LedgerError } from './errors.js';
import { closePeriod, post, reopenPeriod, reverse, type Ledger } from './ledger.js';
import { ACCOUNTS, books, capital, cr, draft, dr } from './test-books.js';

const documentOf = (type: string, id: string, event = 'accrual') => ({
  type,
  id,
  event,
  preparedBy: 'dana',
  approvedBy: 'badr',
});

const refusal = (act: () => unknown): { code: string; problems: unknown } => {
  try {
    act();
  } catch (error) {
    const { code, problems } = error as LedgerError;
    return { code, problems };
  }
  throw new Error('nothing was refused');
};
const linesRefused = (lines: readonly Line[]) =>
  refusal(() => post(books(), draft('2026-01-10', lines), 'badr')).problems;

const paid = (ledger: Ledger, number: number) =>
  reverse(ledger, number, {
    date: '2026-01-20',
    reason: 'posted twice',
    preparedBy: 'amal',
    postedBy: 'badr',
  });

describe('an entry', () => {
  it('needs two lines that balance', () => {
    expect(linesRefused([dr('1000', 5n)])).toEqual([
      { code: 'TOO_FEW_LINES' },
      { code: 'NOT_BALANCED' },
    ]);
    expect(linesRefused([dr('1000', 5n), cr('3000', 4n)])).toEqual([{ code: 'NOT_BALANCED' }]);
  });

  it('names every fault with its line', () => {
    expect(
      linesRefused([
        dr('7777', 0n),
        cr('1100', 5n),
        dr('5000', 3n),
        cr('5999', 2n),
        dr('2000', 4n, { party: ' ' }),
      ]),
    ).toEqual([
      { code: 'UNKNOWN_ACCOUNT', line: 0 },
      { code: 'AMOUNT_NOT_POSITIVE', line: 0 },
      { code: 'PARTY_REQUIRED', line: 1 },
      { code: 'PROJECT_REQUIRED', line: 2 },
      { code: 'ACCOUNT_CLOSED', line: 3 },
      { code: 'PARTY_REQUIRED', line: 4 },
    ]);
  });

  it.each([
    { currency: 'AED', amount: 1n, rate: '1' },
    { currency: 'usd', amount: 1n, rate: '3.6725' },
    { currency: 'USD', amount: 0n, rate: '3.6725' },
    { currency: 'USD', amount: 1n, rate: '0.000' },
    { currency: 'USD', amount: 1n, rate: '-3' },
  ])('refuses the foreign amount $currency $amount at $rate', (foreign) => {
    expect(linesRefused([dr('1000', 5n, { foreign }), cr('3000', 5n)])).toEqual([
      { code: 'FOREIGN_AMOUNT_INVALID', line: 0 },
    ]);
  });

  it('balances in dirhams, whatever the other currency says', () => {
    const foreign = { currency: 'USD', amount: 100n, rate: '3.6725' };
    const { entry } = post(
      books(),
      draft('2026-01-10', [dr('1000', 367n, { foreign }), cr('3000', 367n)]),
      'badr',
    );
    expect(entry.lines[0]?.foreign).toEqual(foreign);
  });

  it('needs words and the two people', () => {
    const blank = draft('2026-01-10', capital('2026-01-10').lines, { memo: ' ', preparedBy: '' });
    expect(refusal(() => post(books(), blank, ' ')).problems).toEqual([
      { code: 'MEMO_REQUIRED' },
      { code: 'PERSON_REQUIRED' },
    ]);
  });
});

describe('posting', () => {
  it('numbers entries without gaps and leaves the earlier books as they were', () => {
    const start = books();
    const first = post(start, capital('2026-01-10'), 'badr');
    expect(() => post(first.ledger, draft('2026-01-11', []), 'badr')).toThrow('ENTRY_INVALID');
    const second = post(first.ledger, capital('2026-01-12'), 'badr');
    expect([first.entry.number, second.entry.number]).toEqual([1, 2]);
    expect(start.entries).toHaveLength(0);
    expect(second.ledger.entries).toHaveLength(2);
  });

  it('keeps a posted entry out of reach of the one who wrote it', () => {
    const lines = [dr('1000', 5n), cr('3000', 5n)];
    const { entry } = post(books(), draft('2026-01-10', lines), 'badr');
    lines.push(dr('1000', 1n));
    (lines[0] as { amount: bigint }).amount = 9n;
    expect(entry.lines.map((line) => line.amount)).toEqual([5n, 5n]);
    expect(() => {
      (entry.lines[0] as { amount: bigint }).amount = 9n;
    }).toThrow(TypeError);
  });

  it('needs a second person for a typed entry, not for one from an approved document', () => {
    expect(() => post(books(), capital('2026-01-10'), 'amal')).toThrow('SAME_PERSON');
    const source = documentOf('supplier_invoice', 'si-1');
    const { entry } = post(books(), { ...capital('2026-01-10'), source }, 'amal');
    expect(entry.source).toEqual(source);
  });

  it('takes a source document once, and again only after a reversal', () => {
    const source = documentOf('supplier_invoice', 'si-1');
    const sourced = { ...capital('2026-01-10'), source };
    const first = post(books(), sourced, 'badr');
    expect(() => post(first.ledger, sourced, 'badr')).toThrow('SOURCE_ALREADY_POSTED');
    const other = { ...sourced, source: { ...source, type: 'pay_run' } };
    expect(post(first.ledger, other, 'badr').entry.number).toBe(2);
    const undone = paid(first.ledger, 1);
    expect(post(undone.ledger, sourced, 'badr').entry.number).toBe(3);
  });
});

describe('a reversal', () => {
  const posted = () => post(books(), capital('2026-01-10', 700n), 'badr').ledger;

  it('swaps the sides and names what it reverses', () => {
    const { entry } = paid(posted(), 1);
    expect(entry).toMatchObject({ number: 2, reverses: 1, reason: 'posted twice', closing: false });
    expect(entry.lines).toEqual([cr('1000', 700n), dr('3000', 700n)]);
  });

  it('happens once and is not itself reversed', () => {
    const { ledger } = paid(posted(), 1);
    expect(() => paid(ledger, 1)).toThrow('ALREADY_REVERSED');
    expect(() => paid(ledger, 2)).toThrow('IS_A_REVERSAL');
    expect(() => paid(ledger, 3)).toThrow('UNKNOWN_ENTRY');
  });

  it('needs a reason, two people and a date not before the entry', () => {
    const about = { date: '2026-01-20', reason: 'x', preparedBy: 'amal', postedBy: 'badr' };
    const ledger = posted();
    expect(() => reverse(ledger, 1, { ...about, reason: ' ' })).toThrow('REASON_REQUIRED');
    expect(() => reverse(ledger, 1, { ...about, postedBy: 'amal' })).toThrow('SAME_PERSON');
    expect(() => reverse(ledger, 1, { ...about, date: '2026-01-09' })).toThrow(
      'REVERSAL_BEFORE_ENTRY',
    );
  });

  it('of an entry from a document needs two people as well', () => {
    const source = documentOf('pay_run', 'r1');
    const { ledger } = post(books(), { ...capital('2026-01-10'), source }, 'badr');
    expect(() =>
      reverse(ledger, 1, { date: '2026-01-20', reason: 'x', preparedBy: 'b', postedBy: 'b' }),
    ).toThrow('SAME_PERSON');
  });

  it('of an entry in a closed month lands in the open one, also on a closed account', () => {
    const closed = closePeriod(posted(), '2026-01');
    const { entry } = paid(closed, 1);
    expect(entry).toMatchObject({ month: '2026-02', late: true, date: '2026-01-20' });
    const withoutBank = ACCOUNTS.map((a) => (a.code === '1000' ? { ...a, closed: true } : a));
    const shut = { ...closed, chart: buildChart(withoutBank) };
    expect(paid(shut, 1).entry.number).toBe(2);
  });

  it('never lands in a month before the entry, also after a month reopens', () => {
    const closed = closePeriod(books(), '2026-01');
    const late = post(closed, capital('2026-01-10'), 'badr').ledger;
    const reopened = reopenPeriod(late, '2026-01', 'an invoice');
    const about = { date: '2026-01-20', reason: 'x', preparedBy: 'amal', postedBy: 'badr' };
    expect(() => reverse(reopened, 1, about)).toThrow('REVERSAL_BEFORE_ENTRY');
    expect(reverse(reopened, 1, { ...about, date: '2026-02-01' }).entry.month).toBe('2026-02');
  });
});

describe('two people, and nothing smuggled in', () => {
  const about = { date: '2026-01-20', reason: 'x', preparedBy: 'amal', postedBy: 'badr' };
  const posted = () => post(books(), capital('2026-01-10'), 'badr').ledger;

  it('are not one person written twice', () => {
    expect(() => post(books(), capital('2026-01-10'), ' amal ')).toThrow('SAME_PERSON');
    expect(() => reverse(posted(), 1, { ...about, postedBy: 'amal ' })).toThrow('SAME_PERSON');
    expect(() => reverse(posted(), 1, { ...about, postedBy: ' ' })).toThrow('PERSON_REQUIRED');
  });

  it.each([
    { preparedBy: 'badr', approvedBy: 'badr' },
    { preparedBy: 'badr ', approvedBy: 'badr' },
    { approvedBy: '' },
    { preparedBy: ' ' },
    { type: '' },
    { event: ' ' },
    { id: ' ' },
  ])('let one person post only a document that two stood behind, not %o', (fault) => {
    const source = { ...documentOf('pay_run', 'r1'), ...fault };
    expect(() => post(books(), { ...capital('2026-01-10'), source }, 'amal')).toThrow(
      'SOURCE_NOT_APPROVED',
    );
  });

  it('take from a draft only what a draft holds', () => {
    const smuggled = { ...capital('2026-01-11'), reverses: 1, reason: 'x', closing: true };
    const { ledger, entry } = post(posted(), smuggled, 'badr');
    expect(entry).not.toHaveProperty('reverses');
    expect(entry).not.toHaveProperty('reason');
    expect(entry.closing).toBe(false);
    expect(reverse(ledger, 1, about).entry.reverses).toBe(1);
  });

  it('take from a reversal only its date, reason and people', () => {
    const smuggled = { ...about, source: documentOf('pay_run', 'r1'), memo: 'mine' };
    const { entry } = reverse(posted(), 1, smuggled);
    expect(entry).not.toHaveProperty('source');
    expect(entry.memo).toBe('A test entry');
  });
});

describe('one entry for one event of a document', () => {
  const with_ = (event: string) => ({
    ...capital('2026-01-10'),
    source: documentOf('payment_claim', 'pc-1', event),
  });

  it('posts what is owed and what was paid, each once', () => {
    const accrued = post(books(), with_('accrual'), 'amal').ledger;
    const paid = post(accrued, with_('payment'), 'amal').ledger;
    expect(paid.entries).toHaveLength(2);
    expect(() => post(paid, with_('payment'), 'amal')).toThrow('SOURCE_ALREADY_POSTED');
  });
});

describe('a posted entry', () => {
  it('shares no object with the draft it came from', () => {
    const foreign = { currency: 'USD', amount: 100n, rate: '3.6725' };
    const source = documentOf('supplier_invoice', 'si-9');
    const lines = [dr('1000', 367n, { foreign }), cr('3000', 367n)];
    const { entry } = post(books(), draft('2026-01-10', lines, { source }), 'amal');
    foreign.rate = '4';
    source.id = 'si-10';
    expect(entry.lines[0]?.foreign?.rate).toBe('3.6725');
    expect(entry.source?.id).toBe('si-9');
    expect(Object.isFrozen(entry.lines[0]?.foreign)).toBe(true);
    expect(Object.isFrozen(entry.source)).toBe(true);
  });
});
