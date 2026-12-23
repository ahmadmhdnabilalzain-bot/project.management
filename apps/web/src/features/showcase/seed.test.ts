import { describe, expect, it } from 'vitest';
import { dayFrom, resolveSeed, uaeToday } from './seed';

describe('dates of the example data', () => {
  it('takes_today_from_the_UAE_clock', () => {
    expect(uaeToday(new Date('2026-12-23T21:30:00Z'))).toBe('2026-12-24');
  });

  it('moves_by_whole_days_over_a_year_end', () => {
    expect(dayFrom('2026-12-30', 3)).toBe('2027-01-02');
    expect(dayFrom('2027-01-02', -3)).toBe('2026-12-30');
  });

  it('adds_a_date_beside_each_day_and_writes_out_the_dates_in_texts', () => {
    const resolved = resolveSeed(
      { day: -30, steps: [{ due_day: 5, note: 'seen {date:-1}' }], holiday: 'Friday' },
      '2026-12-23',
      (day) => `on ${day}`,
    );

    expect(resolved).toEqual({
      day: -30,
      date: '2026-11-23',
      steps: [{ due_day: 5, due_date: '2026-12-28', note: 'seen on 2026-12-22' }],
      holiday: 'Friday',
    });
  });
});
