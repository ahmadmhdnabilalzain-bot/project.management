import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUBMITTAL_CHAIN,
  SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
} from '../domain/review-chain.js';

// Design `specified-against-submitted.md` section 3: a date that passes is told of, never decided.
describe('a review that runs late', () => {
  it.each([
    ['the default chain', DEFAULT_SUBMITTAL_CHAIN],
    ['the chain without a signature', SUBMITTAL_CHAIN_WITHOUT_SIGNATURE],
  ])('has no step of %s that time can answer', (_case, chain) => {
    /** What would let time answer a step. */
    interface Timed {
      readonly key: string;
      readonly allowDeemed?: boolean;
      readonly sla?: { readonly due?: unknown; readonly deemedAfter?: unknown };
    }
    const steps: readonly Timed[] = chain.stages.map(({ step }) => step);
    const answeredByTime = steps.filter(
      (step) => (step.allowDeemed ?? false) || step.sla?.deemedAfter !== undefined,
    );
    expect(steps.length).toBeGreaterThan(0);
    expect(answeredByTime.map((step) => step.key)).toEqual([]);
  });
});
