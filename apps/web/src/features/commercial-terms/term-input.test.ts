import { describe, expect, it } from 'vitest';
import { parseDays, parseRate, rateText } from './term-input';

describe('parseDays', () => {
  it.each([
    ['28', 28],
    [' ٢٨ ', 28],
    ['3650', 3650],
  ])('reads %j', (text, days) => {
    expect(parseDays(text)).toBe(days);
  });

  it.each(['', '0', '3651', '2.5', '-3', 'ten'])('refuses %j', (text) => {
    expect(parseDays(text)).toBeNull();
  });
});

describe('rates', () => {
  it.each([
    ['5', 500],
    ['2.5', 250],
    ['0.07', 7],
    ['٢٫٥', 250],
    ['100', 10_000],
  ])('reads %j as basis points', (text, points) => {
    expect(parseRate(text)).toBe(points);
  });

  it.each(['', '100.01', '1.234', '-1', '5%', '1,5'])('refuses %j', (text) => {
    expect(parseRate(text)).toBeNull();
  });

  it('writes basis points back without trailing zeros', () => {
    expect([500, 250, 7, 10_000, 0].map(rateText)).toEqual(['5', '2.5', '0.07', '100', '0']);
  });
});
