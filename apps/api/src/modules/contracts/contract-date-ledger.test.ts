import { describe, expect, it } from 'vitest';
import { type LedgerEntry, ledgerDates } from './contract-date-ledger.js';

const entry = (seq: number, over: Partial<LedgerEntry>): LedgerEntry => ({
  seq,
  kind: 'eot_accepted',
  dateAfter: '2026-06-30',
  dateStated: null,
  correctsSeq: null,
  daysDelta: 30,
  ...over,
});
const first = entry(1, { kind: 'initial', daysDelta: 0 });
const correction = (seq: number, correctsSeq: number, dateStated: string): LedgerEntry =>
  entry(seq, { kind: 'correction', correctsSeq, dateStated });

describe('ledgerDates', () => {
  it('is empty before the first date', () => {
    expect(ledgerDates([])).toMatchObject({ initial: null, current: null });
  });

  it('adds the accepted days again on a corrected first date', () => {
    const chain = [first, entry(2, {}), entry(3, {}), correction(4, 1, '2027-06-30')];
    expect(ledgerDates(chain)).toMatchObject({ initial: '2027-06-30', current: '2027-08-29' });
  });

  it('corrects the days of one extension and keeps that through a later correction', () => {
    const chain = [first, entry(2, {}), entry(3, {}), correction(4, 2, '2026-07-10')];
    expect(ledgerDates(chain).current).toBe('2026-08-09');
    const again = [...chain, correction(5, 1, '2026-07-31')];
    expect(ledgerDates(again)).toMatchObject({ initial: '2026-07-31', current: '2026-09-09' });
  });
});
