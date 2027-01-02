import { describe, expect, it } from 'vitest';
import { type MonthContext, payLineInput, type PayTerms } from './pay-calculation.days.js';

const terms: PayTerms = {
  startDate: '2026-01-01',
  endDate: null,
  dailyMinutes: 480,
  restDay: 7,
  shiftWorker: false,
  unpaidBreakMinutes: 60,
};
const wage = { basicFils: 300_000, allowancesFils: { housing: 100_000 } };
const march: MonthContext = { month: '2027-03', holidays: new Set(['2027-03-10']), ramadan: [] };

/** A verified pair on one date, in UAE time. */
const shift = (date: string, from: string, to: string) => [
  { direction: 'in' as const, at: `${date}T${from}:00+04:00`, verified: true },
  { direction: 'out' as const, at: `${date}T${to}:00+04:00`, verified: true },
];

describe('the month of one worker', () => {
  it('names every employed date as working, rest day or holiday', () => {
    const { days } = payLineInput(march, terms, wage, []);
    const kindOf = (date: string) => days.find((day) => day.date === date)?.kind;

    expect(days).toHaveLength(31);
    // 7 March 2027 is a Sunday.
    expect([kindOf('2027-03-07'), kindOf('2027-03-08'), kindOf('2027-03-10')]).toEqual([
      'rest_day',
      'working',
      'public_holiday',
    ]);
  });

  it('keeps only the dates of the service', () => {
    const { days, startDate, endDate } = payLineInput(
      march,
      { ...terms, startDate: '2027-03-15', endDate: '2027-03-20' },
      wage,
      [],
    );

    expect(days.map((day) => day.date)).toEqual([
      '2027-03-15',
      '2027-03-16',
      '2027-03-17',
      '2027-03-18',
      '2027-03-19',
      '2027-03-20',
    ]);
    expect([startDate, endDate]).toEqual(['2027-03-15', '2027-03-20']);
  });

  it('takes the unclocked break off a long day and puts the work on its date', () => {
    const { days } = payLineInput(march, terms, wage, shift('2027-03-08', '07:00', '16:00'));

    expect(days.find((day) => day.date === '2027-03-08')?.work?.workedMinutes).toBe(480);
    expect(days.find((day) => day.date === '2027-03-09')?.work).toBeUndefined();
  });

  it('hands over only the work of the twenty days before the month', () => {
    const events = [
      ...shift('2027-02-08', '07:00', '12:00'),
      ...shift('2027-02-09', '07:00', '12:00'),
    ];

    expect(payLineInput(march, terms, wage, events).earlierDays).toEqual([
      { date: '2027-02-09', workedMinutes: 300 },
    ]);
  });
});
