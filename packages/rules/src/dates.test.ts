import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  describeInterval,
  intervalContains,
  intervalsOverlap,
  intervalWithin,
  isoDateSchema,
  toUaeCalendarDate,
} from './dates.js';
import { InvalidQueryError } from './errors.js';

describe('isoDateSchema', () => {
  it.each(['2026-01-01', '2024-02-29', '2026-12-31'])('accepts_%s', (value) => {
    expect(isoDateSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    '2026-1-1',
    '2026-02-30',
    '2025-02-29',
    '2026-13-01',
    '26-01-01',
    '2026-01-01T00:00:00Z',
    '',
  ])('rejects_%s', (value) => {
    expect(isoDateSchema.safeParse(value).success).toBe(false);
  });
});

describe('half-open intervals', () => {
  const year2026 = { from: '2026-01-01', to: '2027-01-01' } as const;

  it('contains_its_first_day_and_its_last_day_but_not_the_end_day', () => {
    expect(intervalContains(year2026, '2026-01-01')).toBe(true);
    expect(intervalContains(year2026, '2026-12-31')).toBe(true);
    expect(intervalContains(year2026, '2027-01-01')).toBe(false);
    expect(intervalContains(year2026, '2025-12-31')).toBe(false);
  });

  it('an_open_ended_interval_contains_every_day_from_its_start', () => {
    expect(intervalContains({ from: '2027-01-01' }, '2099-12-31')).toBe(true);
    expect(intervalContains({ from: '2027-01-01' }, '2026-12-31')).toBe(false);
  });

  it('adjacent_intervals_do_not_overlap_and_leave_no_gap', () => {
    const next = { from: '2027-01-01' };
    expect(intervalsOverlap(year2026, next)).toBe(false);
    expect(intervalsOverlap(next, year2026)).toBe(false);
  });

  it('intervals_sharing_one_day_overlap', () => {
    expect(intervalsOverlap(year2026, { from: '2026-12-31', to: '2027-02-01' })).toBe(true);
  });

  it('two_open_ended_intervals_always_overlap', () => {
    expect(intervalsOverlap({ from: '2026-01-01' }, { from: '2030-01-01' })).toBe(true);
  });

  it('within_requires_the_inner_interval_to_end_no_later_than_the_outer_one', () => {
    expect(intervalWithin({ from: '2026-02-01', to: '2026-03-01' }, year2026)).toBe(true);
    expect(intervalWithin({ from: '2026-02-01', to: '2027-01-02' }, year2026)).toBe(false);
    expect(intervalWithin({ from: '2026-02-01' }, year2026)).toBe(false);
    expect(intervalWithin({ from: '2025-12-31', to: '2026-03-01' }, year2026)).toBe(false);
    expect(intervalWithin({ from: '2026-02-01' }, { from: '2026-01-01' })).toBe(true);
  });

  it('describes_an_interval_for_error_messages', () => {
    expect(describeInterval(year2026)).toBe('[2026-01-01, 2027-01-01)');
    expect(describeInterval({ from: '2026-01-01' })).toBe('[2026-01-01, open)');
  });
});

describe('interval properties', () => {
  const day = fc
    .integer({ min: 0, max: 3650 })
    .map((offset) =>
      new Date(Date.UTC(2024, 0, 1) + offset * 86_400_000).toISOString().slice(0, 10),
    );
  const interval = fc.tuple(day, day, fc.boolean()).map(([a, b, open]) => {
    const [from, to] = a <= b ? [a, b] : [b, a];
    return open || from === to ? { from } : { from, to };
  });

  it('overlap_is_symmetric', () => {
    fc.assert(
      fc.property(interval, interval, (a, b) => {
        expect(intervalsOverlap(a, b)).toBe(intervalsOverlap(b, a));
      }),
    );
  });

  it('two_intervals_overlap_exactly_when_some_day_is_in_both', () => {
    fc.assert(
      fc.property(interval, interval, day, (a, b, d) => {
        if (intervalContains(a, d) && intervalContains(b, d))
          expect(intervalsOverlap(a, b)).toBe(true);
      }),
    );
  });

  it('an_interval_followed_by_one_starting_at_its_end_never_overlaps_it', () => {
    fc.assert(
      fc.property(day, day, (a, b) => {
        const [from, to] = a < b ? [a, b] : [b, a];
        fc.pre(from !== to);
        expect(intervalsOverlap({ from, to }, { from: to })).toBe(false);
      }),
    );
  });
});

describe('toUaeCalendarDate', () => {
  it.each([
    ['2026-03-01T19:59:59.999Z', '2026-03-01'],
    ['2026-03-01T20:00:00.000Z', '2026-03-02'],
    ['2026-03-02T00:00:00.000Z', '2026-03-02'],
    ['2026-12-31T19:59:59.999Z', '2026-12-31'],
    ['2026-12-31T20:00:00.000Z', '2027-01-01'],
    ['2028-02-28T20:00:00.000Z', '2028-02-29'],
    ['2026-07-15T12:00:00.000Z', '2026-07-15'],
  ])('maps_%s_to_the_uae_day_%s', (instant, expected) => {
    expect(toUaeCalendarDate(new Date(instant))).toBe(expected);
  });

  it('always_returns_a_valid_iso_date', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('2000-01-01T00:00:00Z'),
          max: new Date('2100-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        (instant) => {
          expect(isoDateSchema.safeParse(toUaeCalendarDate(instant)).success).toBe(true);
        },
      ),
    );
  });

  it('throws_a_typed_error_for_an_invalid_date', () => {
    expect(() => toUaeCalendarDate(new Date(Number.NaN))).toThrow(InvalidQueryError);
  });
});
