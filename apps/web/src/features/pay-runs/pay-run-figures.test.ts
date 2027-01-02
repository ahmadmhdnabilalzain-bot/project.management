import { describe, expect, it } from 'vitest';
import { currentMonth } from './month';
import { formatDirhams } from './pay-lines';

describe('pay run figures', () => {
  it('writes fils as dirhams without losing a digit', () => {
    expect(formatDirhams(766_616_605, 'en')).toContain('7,666,166.05');
    expect(formatDirhams(5, 'en')).toContain('0.05');
    expect(formatDirhams(-150, 'en')).toContain('1.50');
  });

  it('takes the month from the UAE calendar', () => {
    expect(currentMonth(new Date('2027-01-31T20:00:00Z'))).toBe('2027-02');
  });
});
