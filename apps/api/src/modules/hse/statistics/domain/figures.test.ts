/** The safety figures (design `04-hse-incidents.md` §6.1), on vectors worked out by hand. */
import { describe, expect, it } from 'vitest';
import { figuresOf, monthsBetween, type FigureCase } from './figures.js';

const MONTHS = ['2027-01', '2027-02'];
const hours = (value: number, status = 'confirmed') =>
  MONTHS.map((month) => ({ organisationId: 'main', month, hoursWorked: value, status }));
const cases = (...classes: string[]): FigureCase[] =>
  classes.map((injuryClass) => ({ injuryClass, open: false }));

describe('the months of a period', () => {
  it('crosses a year, both ends included', () => {
    expect(monthsBetween('2026-11', '2027-02')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(monthsBetween('2027-02', '2027-01')).toEqual([]);
  });
});

describe('the figures', () => {
  it('rate lost time per million hours and recordable cases per 200,000', () => {
    const figures = figuresOf({
      months: MONTHS,
      hours: hours(200_000),
      cases: cases('lost_time', 'restricted_work', 'medical_treatment', 'fatality', 'first_aid'),
      nearMisses: [{ open: false }, { open: false }],
    });
    expect(figures).toEqual({
      hoursWorked: 400_000,
      lostTimeCases: 1,
      recordableCases: 4,
      nearMisses: 2,
      ltifr: 2.5,
      trir: 2,
      provisional: false,
    });
  });

  it('show counts and no rate where a month has no hours', () => {
    const figures = figuresOf({
      months: MONTHS,
      hours: hours(1000).slice(1),
      cases: cases('lost_time'),
      nearMisses: [],
    });
    expect(figures).toMatchObject({
      hoursWorked: null,
      lostTimeCases: 1,
      ltifr: null,
      trir: null,
      provisional: true,
    });
  });

  it('show no rate over no hours', () => {
    const figures = figuresOf({ months: MONTHS, hours: hours(0), cases: [], nearMisses: [] });
    expect(figures).toMatchObject({ hoursWorked: 0, ltifr: null, trir: null });
  });

  it('are provisional while an entry is unconfirmed or an incident open', () => {
    const base = { months: MONTHS, cases: [], nearMisses: [] };
    expect(figuresOf({ ...base, hours: hours(10, 'provisional') }).provisional).toBe(true);
    const open = [{ injuryClass: 'lost_time', open: true }];
    expect(figuresOf({ ...base, hours: hours(10), cases: open }).provisional).toBe(true);
    expect(figuresOf({ ...base, hours: hours(10), nearMisses: [{ open: true }] }).provisional).toBe(
      true,
    );
  });

  it('add the companies’ hours of a month, and round a rate to two places', () => {
    const figures = figuresOf({
      months: ['2027-01'],
      hours: [
        { organisationId: 'main', month: '2027-01', hoursWorked: 100_000.1, status: 'confirmed' },
        { organisationId: 'sub', month: '2027-01', hoursWorked: 200_000.2, status: 'confirmed' },
      ],
      cases: cases('lost_time'),
      nearMisses: [],
    });
    expect(figures).toMatchObject({ hoursWorked: 300_000.3, ltifr: 3.33, trir: 0.67 });
  });

  it('show no rate while a company a month needs has no confirmed hours in it', () => {
    const base = { months: MONTHS, cases: [], nearMisses: [] };
    const need = (companies: string[]) => ({ required: () => companies });
    const other = (status: string) => [
      ...hours(10),
      { organisationId: 'sub', month: '2027-01', hoursWorked: 5, status },
    ];
    const empty = { hoursWorked: null, ltifr: null, trir: null, provisional: true };
    // Never entered in the second month, and entered but not confirmed.
    expect(figuresOf({ ...base, hours: other('confirmed'), ...need(['sub']) })).toMatchObject(
      empty,
    );
    expect(
      figuresOf({ ...base, months: ['2027-01'], hours: other('provisional'), ...need(['sub']) }),
    ).toMatchObject(empty);
    expect(figuresOf({ ...base, hours: hours(10), ...need(['main']) })).toMatchObject({
      hoursWorked: 20,
      provisional: false,
    });
  });
});
