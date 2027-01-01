import { describe, expect, it } from 'vitest';
import { movementOn } from './movement.js';

// Saturday and Sunday off; Wednesday 6 January 2027 is a holiday.
const moved = movementOn({ id: 'c', weekdaysOff: [6, 7], holidays: ['2027-01-06'] });

describe('how far a date moved, in working days', () => {
  it.each([
    ['2027-01-04', '2027-01-04', 0],
    ['2027-01-04', '2027-01-05', 1],
    ['2027-01-05', '2027-01-07', 1],
    ['2027-01-08', '2027-01-11', 1],
    ['2027-01-04', '2027-01-18', 9],
    ['2027-01-18', '2027-01-04', -9],
  ])('from %s to %s is %i', (from, to, days) => {
    expect(moved(from, to)).toBe(days);
  });

  it('refuses_a_date_outside_the_calendar', () => {
    expect(() => moved('1999-12-31', '2027-01-04')).toThrow('2000 to 2099');
  });
});
