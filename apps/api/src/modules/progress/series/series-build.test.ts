import { describe, expect, it } from 'vitest';
import { sealedChangesOf } from './series-build.js';
import type { LeafLedger } from './series.repository.js';

// Tuesday the 10th of March 2026; its week ends on Friday the 13th.
const dataDate = '2026-03-10';
// The day the report is sealed: decisions of later days are not part of it.
const today = '2026-03-25';
const claim = (asOfDate: string, entrySeq: number, ppm: number) => ({ asOfDate, entrySeq, ppm });
const decision = (asOfDate: string, entrySeq: number, decidedOn: string, ppm: number) => ({
  ...claim(asOfDate, entrySeq, ppm),
  decidedOn,
  decidedOrder: 0,
});
const ledger = (parts: Partial<LeafLedger>): LeafLedger => ({
  claims: [],
  decisions: [],
  newestAt: null,
  ...parts,
});

describe('the series a frozen report seals', () => {
  it('leaves out work dated after the data date, even in the same week', () => {
    const sealed = sealedChangesOf(
      ledger({
        claims: [claim('2026-03-09', 1, 100), claim('2026-03-11', 2, 900)],
        decisions: [decision('2026-03-11', 2, '2026-03-11', 900)],
      }),
      dataDate,
      today,
    );

    expect(sealed).toEqual({
      claimed: [{ weekEnding: '2026-03-13', ppm: 100 }],
      certified: [],
      certifiedLater: false,
    });
  });

  it('holds the newest decision on the newest work, dated by the work', () => {
    const sealed = sealedChangesOf(
      ledger({
        decisions: [
          decision('2026-03-02', 2, '2026-03-03', 500),
          decision('2026-03-02', 2, '2026-03-12', 450),
          // A later decision on older work does not replace it.
          decision('2026-02-25', 1, '2026-03-20', 100),
        ],
      }),
      dataDate,
      today,
    );

    expect(sealed.certified).toEqual([
      { weekEnding: '2026-02-27', ppm: 100 },
      { weekEnding: '2026-03-06', ppm: 450 },
    ]);
    expect(sealed.certifiedLater).toBe(true);
  });

  it('has nothing to note where the figure was decided by the data date', () => {
    const decisions = [decision('2026-03-02', 1, dataDate, 500)];

    expect(sealedChangesOf(ledger({ decisions }), dataDate, today).certifiedLater).toBe(false);
  });

  it('notes nothing for older work decided late, beneath a figure decided in time', () => {
    const decisions = [
      decision('2026-03-02', 2, dataDate, 500),
      decision('2026-02-25', 1, '2026-03-20', 100),
    ];

    expect(sealedChangesOf(ledger({ decisions }), dataDate, today).certifiedLater).toBe(false);
  });

  it('takes no decision made after the day it is sealed, should midnight pass meanwhile', () => {
    const decisions = [
      decision('2026-03-02', 1, today, 500),
      decision('2026-03-02', 1, '2026-03-26', 900),
    ];

    expect(sealedChangesOf(ledger({ decisions }), dataDate, today).certified).toEqual([
      { weekEnding: '2026-03-06', ppm: 500 },
    ]);
  });
});
