import { describe, expect, it } from 'vitest';
import { complianceDay, type DayReport, workingDaysOf } from './report.compliance.js';

const DUBAI = { timeZone: 'Asia/Dubai', submitDueTime: '18:00' };
/** Thursday 5 March 2026, 17:59 and 18:00 on site. */
const BEFORE = { ...DUBAI, now: new Date('2026-03-05T13:59:00Z') };
const AFTER = { ...DUBAI, now: new Date('2026-03-05T14:00:00Z') };
const weekdays = {
  isWorkingDay: (date: string) => ![0, 6].includes(new Date(date).getUTCDay()),
};

const report = (over: Partial<DayReport>): DayReport => ({
  date: '2026-03-04',
  sent: false,
  returned: false,
  lateEntry: false,
  ...over,
});

describe('the days of a compliance calendar', () => {
  it('are the working days of the period that have begun on site', () => {
    const period = { from: '2026-02-27', to: '2026-03-10' };

    expect(workingDaysOf(weekdays, period, BEFORE)).toEqual([
      '2026-02-27',
      '2026-03-02',
      '2026-03-03',
      '2026-03-04',
      '2026-03-05',
    ]);
  });

  it('stop at the end of the period when that is past', () => {
    expect(workingDaysOf(weekdays, { from: '2026-03-02', to: '2026-03-03' }, AFTER)).toEqual([
      '2026-03-02',
      '2026-03-03',
    ]);
  });

  it('begin on the site day, not the UTC one', () => {
    const night = { ...DUBAI, now: new Date('2026-03-05T20:30:00Z') };

    expect(workingDaysOf(weekdays, { from: '2026-03-06', to: '2026-03-06' }, night)).toEqual([
      '2026-03-06',
    ]);
  });
});

describe('a day of a company', () => {
  it('is due until the time for sending, and missing from it on', () => {
    expect(complianceDay('2026-03-05', [], BEFORE).state).toBe('due');
    expect(complianceDay('2026-03-05', [], AFTER).state).toBe('missing');
  });

  it('is missing once it is past, whatever the time of day', () => {
    expect(complianceDay('2026-03-04', [], BEFORE).state).toBe('missing');
  });

  it('is missing while its report is only a draft', () => {
    expect(complianceDay('2026-03-04', [report({})], AFTER).state).toBe('missing');
  });

  it('is returned while its report waits for a correction', () => {
    expect(complianceDay('2026-03-04', [report({ returned: true })], AFTER).state).toBe('returned');
  });

  it('is sent when any report of the day is, and says that it was entered late', () => {
    const reports = [report({ returned: true }), report({ sent: true, lateEntry: true })];

    expect(complianceDay('2026-03-04', reports, AFTER)).toEqual({
      date: '2026-03-04',
      state: 'sent',
      lateEntry: true,
    });
  });

  it('does not take the report of another day', () => {
    expect(complianceDay('2026-03-03', [report({ sent: true })], AFTER).state).toBe('missing');
  });
});
