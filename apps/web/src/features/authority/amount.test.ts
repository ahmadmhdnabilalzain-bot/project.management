import { describe, expect, it } from 'vitest';
import { filsOf } from './amount';

describe('a typed amount', () => {
  it.each([
    ['1', 100],
    ['1,250.5', 125_050],
    ['73519.12', 7_351_912],
    ['0.01', 1],
  ])('reads_%s', (typed, fils) => {
    expect(filsOf(typed)).toBe(fils);
  });

  it.each(['', '0', '-5', '1.234', 'AED 5', '1e3'])('refuses_%s', (typed) => {
    expect(filsOf(typed)).toBeUndefined();
  });
});
