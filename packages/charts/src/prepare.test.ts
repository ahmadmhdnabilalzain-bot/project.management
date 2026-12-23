import { describe, expect, it } from 'vitest';
import { ChartDataError, type ChartErrorCode } from './errors.js';
import { prepareSeries } from './prepare.js';
import type { SeriesInput } from './types.js';

const codeOf = (run: () => unknown): ChartErrorCode | undefined => {
  try {
    run();
  } catch (error) {
    if (error instanceof ChartDataError) return error.code;
    throw error;
  }
  return undefined;
};

const series = (points: SeriesInput['points'], id = 's'): SeriesInput => ({
  id,
  label: id,
  points,
});

describe('prepareSeries', () => {
  it('converts calendar dates to epoch milliseconds and keeps gaps as null', () => {
    const [prepared] = prepareSeries(
      [
        series([
          { x: '2026-03-06', y: 1 },
          { x: '2026-03-13', y: null },
        ]),
      ],
      'time',
    );
    expect(prepared?.points).toEqual([
      { x: Date.UTC(2026, 2, 6), y: 1 },
      { x: Date.UTC(2026, 2, 13), y: null },
    ]);
  });

  it('accepts numbers on a linear axis', () => {
    const [prepared] = prepareSeries(
      [
        series([
          { x: 1, y: 2 },
          { x: 2, y: 3 },
        ]),
      ],
      'linear',
    );
    expect(prepared?.points.map((p) => p.x)).toEqual([1, 2]);
  });

  it.each([
    ['a number on a time axis', 'time', [{ x: 5, y: 1 }], 'CHART_X_KIND_MISMATCH'],
    ['a string on a linear axis', 'linear', [{ x: '2026-03-06', y: 1 }], 'CHART_X_KIND_MISMATCH'],
    ['a NaN x on a linear axis', 'linear', [{ x: Number.NaN, y: 1 }], 'CHART_X_KIND_MISMATCH'],
    ['an impossible date', 'time', [{ x: '2026-02-30', y: 1 }], 'CHART_INVALID_DATE'],
    [
      'an infinite y',
      'time',
      [{ x: '2026-03-06', y: Number.POSITIVE_INFINITY }],
      'CHART_INVALID_VALUE',
    ],
    [
      'points out of order',
      'time',
      [
        { x: '2026-03-13', y: 1 },
        { x: '2026-03-06', y: 1 },
      ],
      'CHART_INVALID_VALUE',
    ],
    [
      'a repeated x',
      'time',
      [
        { x: '2026-03-06', y: 1 },
        { x: '2026-03-06', y: 2 },
      ],
      'CHART_INVALID_VALUE',
    ],
  ] as const)('rejects %s', (_name, kind, points, code) => {
    expect(codeOf(() => prepareSeries([series(points)], kind))).toBe(code);
  });

  it('rejects a duplicate series id', () => {
    expect(codeOf(() => prepareSeries([series([], 'a'), series([], 'a')], 'time'))).toBe(
      'CHART_DUPLICATE_ID',
    );
  });

  it('rejects more than six series', () => {
    const many = Array.from({ length: 7 }, (_, i) => series([], `s${i}`));
    expect(codeOf(() => prepareSeries(many, 'time'))).toBe('CHART_TOO_MANY_SERIES');
  });

  it('never puts a data value in an error message', () => {
    expect.assertions(2);
    try {
      prepareSeries([series([{ x: '2026-03-06', y: Number.NaN }])], 'time');
    } catch (error) {
      expect((error as Error).message).not.toContain('NaN');
      expect((error as Error).message).toContain('series "s" point 0');
    }
  });
});
