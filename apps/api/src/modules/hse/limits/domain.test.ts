import { describe, expect, it } from 'vitest';
import { effectiveLimits } from './domain.js';

const PROJECT = [
  { key: 'gas.oxygen.min', value: 19.5 },
  { key: 'gas.flammable.max', value: 10 },
] as const;

describe('the limits that hold for a company', () => {
  it('takes the stricter of the two, whichever way strict is', () => {
    const own = [
      { key: 'gas.oxygen.min', value: 20 },
      { key: 'gas.flammable.max', value: 5 },
    ] as const;
    expect(effectiveLimits(PROJECT, own)).toEqual({
      'gas.oxygen.min': 20,
      'gas.flammable.max': 5,
    });
  });

  it('keeps the project’s when it was tightened past the company’s', () => {
    const own = [{ key: 'gas.flammable.max', value: 15 }] as const;
    expect(effectiveLimits(PROJECT, own)['gas.flammable.max']).toBe(10);
  });

  it('counts no company limit where the project has none', () => {
    const own = [{ key: 'gas.carbon_monoxide.max', value: 5 }] as const;
    expect(effectiveLimits([], own)).toEqual({});
  });
});
