import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { roundHalfUpDiv } from './int.js';
import {
  certifiedChanges,
  claimedChanges,
  rollSeries,
  seriesDates,
  weekEndingOf,
  type SeriesLeaf,
} from './series.js';

const claim = (asOfDate: string, entrySeq: number, ppm: number) => ({ asOfDate, entrySeq, ppm });
const decision = (
  decidedOn: string,
  decidedOrder: number,
  asOfDate: string,
  entrySeq: number,
  ppm: number,
) => ({ decidedOn, decidedOrder, asOfDate, entrySeq, ppm });

describe('weekEndingOf', () => {
  it('is the Friday on or after the date', () => {
    expect(weekEndingOf('2026-03-06')).toBe('2026-03-06'); // a Friday
    expect(weekEndingOf('2026-03-07')).toBe('2026-03-13'); // Saturday
    expect(weekEndingOf('2026-03-05')).toBe('2026-03-06'); // Thursday
  });
});

describe('claimedChanges', () => {
  it('keeps for each week the claim with the latest date, then the latest record', () => {
    expect(
      claimedChanges([
        claim('2026-03-05', 3, 400),
        claim('2026-03-02', 1, 100),
        claim('2026-03-05', 2, 300),
        claim('2026-03-09', 4, 500),
      ]),
    ).toEqual([
      { weekEnding: '2026-03-06', ppm: 400 },
      { weekEnding: '2026-03-13', ppm: 500 },
    ]);
  });

  it('a backdated claim changes its own week and none after a newer claim', () => {
    expect(claimedChanges([claim('2026-03-20', 1, 800), claim('2026-03-04', 2, 200)])).toEqual([
      { weekEnding: '2026-03-06', ppm: 200 },
      { weekEnding: '2026-03-20', ppm: 800 },
    ]);
  });
});

describe('certifiedChanges', () => {
  it('dates a certified value by the day it was decided, not the day it was claimed for', () => {
    expect(certifiedChanges([decision('2026-03-17', 1, '2026-03-05', 1, 300)])).toEqual([
      { weekEnding: '2026-03-20', ppm: 300 },
    ]);
  });

  it('a later decision on an older claim does not replace the certified value', () => {
    expect(
      certifiedChanges([
        decision('2026-03-10', 1, '2026-03-09', 2, 600),
        decision('2026-03-17', 2, '2026-03-05', 1, 300),
      ]),
    ).toEqual([{ weekEnding: '2026-03-13', ppm: 600 }]);
  });

  it('two decisions in one week keep the later one', () => {
    expect(
      certifiedChanges([
        decision('2026-03-10', 2, '2026-03-09', 2, 600),
        decision('2026-03-09', 1, '2026-03-09', 2, 500),
      ]),
    ).toEqual([{ weekEnding: '2026-03-13', ppm: 600 }]);
  });
});

describe('seriesDates', () => {
  it('runs from the first week, through the data date itself, to the last planned week', () => {
    expect(seriesDates({ start: '2026-03-02', end: '2026-03-25', dataDate: '2026-03-11' })).toEqual(
      ['2026-03-06', '2026-03-11', '2026-03-13', '2026-03-20', '2026-03-27'],
    );
  });

  it('does not repeat a data date that is a week ending', () => {
    expect(seriesDates({ start: '2026-03-06', end: '2026-03-06', dataDate: '2026-03-06' })).toEqual(
      ['2026-03-06'],
    );
  });

  it('never gives more than 520 points: the far end goes, the history stays', () => {
    // A finish typed as 2062 must not push the weeks already worked off the curve.
    const dates = seriesDates({ start: '2026-01-02', end: '2062-01-06', dataDate: '2026-03-11' });

    expect(dates).toHaveLength(520);
    expect(dates.slice(0, 2)).toEqual(['2026-01-02', '2026-01-09']);
    expect(dates).toContain('2026-03-11');
  });

  it('keeps the data date when more than 520 weeks lie before it', () => {
    const dates = seriesDates({ start: '2000-01-07', end: '2030-01-04', dataDate: '2026-03-11' });

    expect(dates).toHaveLength(520);
    expect(dates[0]).toBe('2000-01-07');
    expect(dates.at(-1)).toBe('2026-03-11');
  });
});

describe('rollSeries: design WE-10', () => {
  const leaf = (nano: number, claimed: number[], planned: number[]): SeriesLeaf => ({
    nano,
    claimed: claimed.map((pct, i) => ({ weekEnding: week(i), ppm: pct * 10_000 })),
    certified: [],
    planned: weeks.map((_, i) => (planned[i] ?? 0) * 10_000),
  });
  const weeks = ['2026-03-06', '2026-03-13', '2026-03-20', '2026-03-27'];
  const week = (i: number): string => weeks[i] ?? '';
  const leaves = [
    leaf(600_000_000, [20, 45, 60, 80], [25, 50, 75, 100]),
    leaf(400_000_000, [0, 0, 30, 55], [0, 0, 50, 100]),
  ];

  it('plans 15, 30, 65, 100 and claims 12, 27, 48, 70', () => {
    const points = rollSeries(leaves, { dates: weeks, dataDate: '2026-03-27' });
    expect(points.map((p) => p.plannedBp)).toEqual([1500, 3000, 6500, 10_000]);
    expect(points.map((p) => p.claimedBp)).toEqual([1200, 2700, 4800, 7000]);
    expect(points.map((p) => p.certifiedBp)).toEqual([0, 0, 0, 0]);
    expect(points.map((p) => p.svPoints)).toEqual([-1500, -3000, -6500, -10_000]);
  });

  it('carries the planned value only after the data date', () => {
    const points = rollSeries(leaves, { dates: weeks, dataDate: '2026-03-20' });
    expect(points[3]).toEqual({
      date: '2026-03-27',
      certifiedBp: null,
      claimedBp: null,
      plannedBp: 10_000,
      svPoints: null,
    });
  });

  it('withholds the plan where one weighted leaf has none', () => {
    const [first, second] = leaves as [SeriesLeaf, SeriesLeaf];
    const points = rollSeries([first, { ...second, planned: null }], {
      dates: weeks,
      dataDate: '2026-03-27',
    });
    expect(points.map((p) => p.plannedBp)).toEqual([null, null, null, null]);
    expect(points.map((p) => p.svPoints)).toEqual([null, null, null, null]);
  });

  it('a leaf of weight zero without a plan does not withhold the plan of the others', () => {
    const points = rollSeries([...leaves, { nano: 0, claimed: [], certified: [], planned: null }], {
      dates: weeks,
      dataDate: '2026-03-27',
    });
    expect(points.map((p) => p.plannedBp)).toEqual([1500, 3000, 6500, 10_000]);
  });

  it("a scope's own weekly curve takes the place of the leaves' plan", () => {
    const points = rollSeries(leaves, {
      dates: weeks,
      dataDate: '2026-03-27',
      scopePlanned: weeks.map(() => 500_000),
    });
    expect(points.map((p) => p.plannedBp)).toEqual([5000, 5000, 5000, 5000]);
  });

  it('a scope with no weighted leaf has no figures', () => {
    const points = rollSeries([], { dates: weeks, dataDate: '2026-03-27' });
    expect(points.every((p) => p.claimedBp === null && p.plannedBp === null)).toBe(true);
  });

  it('rounds once, from the exact numerator, as the roll-up does', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.integer({ min: 1, max: 1_000_000_000 }),
            fc.integer({ min: 0, max: 1_000_000 }),
          ),
          {
            minLength: 1,
            maxLength: 20,
          },
        ),
        (pairs) => {
          const [point] = rollSeries(
            pairs.map(([nano, ppm]) => ({
              nano,
              claimed: [{ weekEnding: week(0), ppm }],
              certified: [],
              planned: null,
            })),
            { dates: [week(0)], dataDate: week(0) },
          );
          const num = pairs.reduce((sum, [nano, ppm]) => sum + BigInt(nano) * BigInt(ppm), 0n);
          const wsub = pairs.reduce((sum, [nano]) => sum + BigInt(nano), 0n);
          const ppm = roundHalfUpDiv(num, wsub);
          expect(point?.claimedBp).toBe(Number(roundHalfUpDiv(ppm, 100n)));
        },
      ),
    );
  });
});
