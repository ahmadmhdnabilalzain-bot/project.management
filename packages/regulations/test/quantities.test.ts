import { must } from './reference.js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  clausesIn,
  compareWithLimit,
  datesIn,
  latinDigits,
  quantitiesIn,
} from '../src/quantities.js';

const read = (text: string) =>
  quantitiesIn(text).map(({ value, unit, bound }) => [value, unit, bound]);

describe('numbers with units', () => {
  it('reads_values_units_and_bounds', () => {
    expect(read('at least 0.45 m above the road, up to **70%**, fine AED 50,000')).toEqual([
      [0.45, 'm', 'min'],
      [70, '%', 'max'],
      [50000, 'AED', null],
    ]);
    expect(read('≤3 m high, riser ≥ 10 cm, 1.4 m² each')).toEqual([
      [3, 'm', 'max'],
      [10, 'cm', 'min'],
      [1.4, 'm²', null],
    ]);
  });

  it('gives_both_ends_of_a_range_the_unit', () => {
    expect(read('basement 3.0 to 4.0 m, 07:00–20:00, fine AED 50,000–2,000,000')).toEqual([
      [3, 'm', null],
      [4, 'm', null],
      [7, 'h:m', null],
      [20, 'h:m', null],
      [50000, 'AED', null],
      [2000000, 'AED', null],
    ]);
  });

  it('keeps_a_number_without_a_unit_bare', () => {
    expect(read('up to 4 units')).toEqual([[4, null, 'max']]);
  });

  it('does_not_take_a_date_a_clause_or_an_entry_id_for_a_quantity', () => {
    expect(read('Art. 13 of Law No. 4 of 1983, in force 27 February 2026 (FED-CIV-007)')).toEqual(
      [],
    );
  });

  it('reads_arabic_digits', () => {
    expect(latinDigits('١٫٥ م ۳')).toBe('1.5 م 3');
    expect(read('ارتداد ١٫٥ م')).toEqual([[1.5, 'm', null]]);
  });

  it('reads_dates_and_clauses_in_one_spelling', () => {
    expect(datesIn('on 27 February 2026, 1 Jun 2026, 2026-07-01 and in June 2025')).toEqual([
      '2026-02-27',
      '2026-06-01',
      '2026-07-01',
      '2025-06',
    ]);
    expect(clausesIn('Art. 13, article 16, Table B.4, clause 4.2.1, §7 and Law No. 3')).toEqual([
      'art 13',
      'art 16',
      'table b.4',
      'clause 4.2.1',
      '§ 7',
      'law 3',
    ]);
  });
});

describe('a measured value against a limit', () => {
  const limit = must(quantitiesIn('at least 1.5 m from the boundary')[0]);

  it('is_compared_across_units_of_one_dimension', () => {
    expect(compareWithLimit({ value: 1500, unit: 'mm' }, limit)).toBe('meets');
    expect(compareWithLimit({ value: 149, unit: 'cm' }, limit)).toBe('does_not_meet');
  });

  it('is_not_compared_across_dimensions_or_without_a_bound', () => {
    expect(compareWithLimit({ value: 2, unit: 'm²' }, limit)).toBe('cannot_compare');
    expect(compareWithLimit({ value: 2, unit: 'm' }, must(quantitiesIn('2 m')[0]))).toBe(
      'cannot_compare',
    );
  });

  it('never_says_meets_below_a_minimum_or_above_a_maximum', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10000 }),
        fc.integer({ min: 1, max: 10000 }),
        (a, b) => {
          const min = must(quantitiesIn(`at least ${String(b)} mm`)[0]);
          const max = must(quantitiesIn(`up to ${String(b)} mm`)[0]);
          expect(compareWithLimit({ value: a / 10, unit: 'cm' }, min) === 'meets').toBe(a >= b);
          expect(compareWithLimit({ value: a / 1000, unit: 'm' }, max) === 'meets').toBe(a <= b);
        },
      ),
    );
  });
});
