import { describe, expect, it } from 'vitest';
import type { ConsumerDefinition } from './define-consumer.js';
import { assertPoolFits } from './pool-fit.js';

const consumer = (name: string, concurrency: number, needsSecondConnection: boolean) =>
  ({ name, concurrency, needsSecondConnection }) as ConsumerDefinition;

describe('assertPoolFits', () => {
  it('accepts a pool with one connection more than the deliveries that need two', () => {
    const consumers = [consumer('a.one', 2, true), consumer('b.two', 50, false)];
    expect(() => {
      assertPoolFits(consumers, 3);
    }).not.toThrow();
  });

  it('refuses a pool those deliveries could fill, naming them and the setting', () => {
    const consumers = [consumer('a.one', 2, true), consumer('b.two', 3, true)];
    expect(() => {
      assertPoolFits(consumers, 5);
    }).toThrow(/DATABASE_POOL_MAX.*at least 6.*a\.one, b\.two/);
  });
});
