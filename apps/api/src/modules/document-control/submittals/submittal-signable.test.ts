import { SUBMITTAL_OUTCOMES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { INTENTS_FOR } from '../../signatures/services/step-signature-verifier.js';
import { DEFAULT_SUBMITTAL_CHAIN } from './domain/review-chain.js';
import { SUBMITTAL_INTENTS } from './submittal-signable.js';

describe('what a submittal review can be signed with', () => {
  it.each(SUBMITTAL_OUTCOMES)('has an intent for %s that the engine accepts', (outcome) => {
    const [intent] = SUBMITTAL_INTENTS[outcome];

    expect(INTENTS_FOR[outcome]).toContain(intent);
  });

  it('is never asked for an outcome without one by the default chain', () => {
    const offered = DEFAULT_SUBMITTAL_CHAIN.stages.flatMap(({ step }) =>
      step.outcomes.map((entry) => (typeof entry === 'string' ? entry : entry.outcome)),
    );

    for (const outcome of offered) expect(SUBMITTAL_OUTCOMES).toContain(outcome);
  });
});
