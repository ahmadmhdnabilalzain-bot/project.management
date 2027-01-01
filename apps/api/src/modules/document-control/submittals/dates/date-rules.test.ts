import { describe, expect, it } from 'vitest';
import { WorkingCalendar } from '../../../../platform/calendar/working-calendar.js';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';
import { assertDayAllowed, assertLater } from './date-rules.js';

// Saturday and Sunday off, one holiday on a Wednesday.
const calendar = new WorkingCalendar({ weekendDays: [6, 7], holidays: ['2026-12-02'] });
// Monday 23 November in the UAE, though still Sunday by UTC.
const now = new Date('2026-11-22T21:00:00Z');

function messageOf(run: () => void): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof RequestValidationError) return error.fieldErrors[0]?.message ?? '';
    throw error;
  }
}
const day = (given: string) =>
  messageOf(() => {
    assertDayAllowed('date', given, { calendar, now });
  });

describe('the day a date may be moved to', () => {
  it('is a working day after today in the UAE', () => {
    expect(day('2026-11-24')).toBeNull();
    expect(day('2026-11-23')).toBe('MUST_BE_AFTER_TODAY');
    expect(day('2026-11-28')).toBe('DAY_OFF:2026-11-30');
    expect(day('2026-12-02')).toBe('DAY_OFF:2026-12-03');
  });

  it('lies within 180 days', () => {
    // 22 May is a Saturday, so the day before it is the last that passes both rules.
    expect(day('2027-05-21')).toBeNull();
    expect(day('2027-05-24')).toBe('TOO_FAR_AHEAD');
  });

  it('is later than the date in force', () => {
    const later = (given: string) =>
      messageOf(() => {
        assertLater('date', given, '2026-11-30');
      });
    expect(later('2026-12-01')).toBeNull();
    for (const given of ['2026-11-30', '2026-11-27']) {
      expect(later(given)).toBe('MUST_BE_LATER:2026-11-30');
    }
  });
});
