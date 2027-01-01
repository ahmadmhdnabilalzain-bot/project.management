import { describe, expect, it } from 'vitest';
import { expiryWarning } from './values.js';

describe('the warning a security is owed', () => {
  it.each([
    [91, null],
    [90, 'before_90'],
    [61, 'before_90'],
    [60, 'before_60'],
    [31, 'before_60'],
    [30, 'before_30'],
    [15, 'before_30'],
    [14, 'day_14'],
    [1, 'day_1'],
    [0, 'day_0'],
    [-1, null],
  ])('%i days before expiry', (daysLeft, expected) => {
    expect(expiryWarning(daysLeft)).toBe(expected);
  });
});
