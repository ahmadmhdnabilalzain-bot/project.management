import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatCivilDate, isCivilDate, parseCivilDate } from './civil-date.js';

describe('civil dates (design §2.4.2, §3.3)', () => {
  it('maps the epoch and known days', () => {
    expect(parseCivilDate('1970-01-01')).toBe(0);
    expect(parseCivilDate('1970-01-02')).toBe(1);
    expect(parseCivilDate('1969-12-31')).toBe(-1);
    expect(parseCivilDate('2000-03-01')).toBe(11_017);
    expect(parseCivilDate('2026-12-07')).toBe(20_794);
  });

  it('knows leap years: 2024 and 2000 are, 1900 and 2100 are not', () => {
    expect(isCivilDate('2024-02-29')).toBe(true);
    expect(isCivilDate('2000-02-29')).toBe(true);
    expect(isCivilDate('1900-02-29')).toBe(false);
    expect(isCivilDate('2100-02-29')).toBe(false);
    expect(isCivilDate('2023-02-29')).toBe(false);
  });

  it.each([
    '2026-13-01',
    '2026-00-10',
    '2026-04-31',
    '2026-01-00',
    '0000-01-01',
    '26-01-01',
    '2026-1-1',
    '2026/01/01',
    ' 2026-01-01',
    '2026-01-01 ',
    '2026-01-01T00:00:00Z',
    '',
    'x',
    '２０２６-01-01',
  ])('rejects %j', (text) => {
    expect(isCivilDate(text)).toBe(false);
  });

  it('covers years 0001 to 9999 and no further', () => {
    expect(parseCivilDate('0001-01-01')).toBe(-719_162);
    expect(parseCivilDate('9999-12-31')).toBe(2_932_896);
    expect(formatCivilDate(-719_162)).toBe('0001-01-01');
    expect(formatCivilDate(2_932_896)).toBe('9999-12-31');
  });

  it('round-trips every day from year 1 to 9999 (property over the whole range)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -719_162, max: 2_932_896 }),
        (day) => parseCivilDate(formatCivilDate(day)) === day,
      ),
      { seed: 1, numRuns: 20_000 },
    );
  });

  it('consecutive days differ by one', () => {
    fc.assert(
      fc.property(fc.integer({ min: -719_162, max: 2_932_895 }), (day) => {
        const next = parseCivilDate(formatCivilDate(day + 1));
        return next === day + 1;
      }),
      { seed: 2, numRuns: 5_000 },
    );
  });
});
