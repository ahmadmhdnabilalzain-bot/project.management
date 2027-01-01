import { describe, expect, it } from 'vitest';
import { isWorkingDay, onWorkingDay, siteDaysUpTo } from './calendar';

describe('the working days of the tower', () => {
  it.each([
    ['2026-12-26', 'a Saturday', true, false],
    ['2026-12-27', 'a Sunday', false, false],
    ['2027-01-01', '1 January', false, false],
    ['2026-12-24', 'a Thursday', true, true],
  ])('reads_%s_(%s)', (day, _, site, office) => {
    expect(isWorkingDay(day, 'site')).toBe(site);
    expect(isWorkingDay(day, 'office')).toBe(office);
  });

  it('moves_an_event_back_to_a_working_day_of_the_one_who_acts', () => {
    expect(onWorkingDay('2026-12-27', 'site')).toBe('2026-12-26');
    expect(onWorkingDay('2026-12-27', 'office')).toBe('2026-12-25');
  });

  it('gives_the_attendance_letters_site_days_only', () => {
    expect(siteDaysUpTo('2027-01-03', 4)).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-02',
    ]);
  });
});
