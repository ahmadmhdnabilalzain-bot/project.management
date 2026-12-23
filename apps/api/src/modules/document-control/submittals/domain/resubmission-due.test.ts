import { describe, expect, it } from 'vitest';
import { WorkingCalendar } from '../../../../platform/calendar/working-calendar.js';
import { resubmissionDue } from './resubmission-due.js';

const returning = { stepKey: 'consultantReview', outcome: 'revise_and_resubmit' };
/** 22:00 UTC on Sunday the 6th: already Monday the 7th in the UAE. */
const now = new Date('2026-12-06T22:00:00Z');
const calendar = new WorkingCalendar({
  weekendDays: [6, 7],
  holidays: ['2026-12-14'],
  unconfirmedHolidays: [],
});
const due = (given?: string) => resubmissionDue(returning, given, { calendar, now });

describe('the date to send a returned submittal again', () => {
  it('is seven days from today in the UAE, moved past a holiday, when none is named', () => {
    expect(due()).toBe('2026-12-15');
  });

  it('is the date the reviewer names, from tomorrow to half a year on', () => {
    expect(due('2026-12-08')).toBe('2026-12-08');
    expect(() => due('2026-12-07')).toThrow();
    expect(() => due('2062-12-08')).toThrow();
  });

  it('is not moved when the reviewer names a day off: the next working day is offered', () => {
    expect(() => due('2026-12-12')).toThrow(
      expect.objectContaining({
        fieldErrors: [{ path: 'resubmissionDueOn', message: 'DAY_OFF:2026-12-15' }],
      }) as Error,
    );
  });

  it.each([
    ['an approval', { stepKey: 'consultantReview', outcome: 'approved' }],
    ['the contractor’s own check', { stepKey: 'contractorCheck', outcome: 'revise_and_resubmit' }],
  ])('is not taken with %s', (_what, step) => {
    expect(resubmissionDue(step, undefined, { calendar, now })).toBeNull();
    expect(() => resubmissionDue(step, '2026-12-21', { calendar, now })).toThrow();
  });
});
