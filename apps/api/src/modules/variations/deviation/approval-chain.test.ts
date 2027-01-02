import { describe, expect, it } from 'vitest';
import {} from '../../platform/workflow/domain/definition.js';
import type { WorkflowState } from '../../platform/workflow/domain/state.js';
import { decide, start, type TestDepsOptions } from '../../platform/workflow/domain/testing.js';
import { DEFAULT_DEVIATION_CHAIN, DEVIATION_STEPS } from './approval-chain.js';

const CHAIN: WorkflowDefinition = { commercialFacts: [], ...DEFAULT_DEVIATION_CHAIN };

const OPENED: TestDepsOptions = {
  candidates: {
    [DEVIATION_STEPS.assessment]: ['assessor'],
    [DEVIATION_STEPS.owner]: ['starter', 'owner'],
  },
};

/** A chain `starter` submitted, with the consultant's step taken. It waits for the owner. */
async function awaitingTheOwner(): Promise<WorkflowState> {
  const { state } = await start(CHAIN, {
    ...OPENED,
    input: { submitterId: 'starter', factsPublic: { ownerRequired: true } },
  });
  const assessed = await decide(
    state,
    CHAIN,
    DEVIATION_STEPS.assessment,
    { actorId: 'assessor' },
    OPENED,
  );
  return assessed.state;
}

const ownerDecision = (state: WorkflowState, actorId: string) =>
  decide(
    state,
    CHAIN,
    DEVIATION_STEPS.owner,
    // The signature's proof is the verifier's job; here it passes, so that the other rules show.
    { actorId, signatureEventId: 'signature-1' },
    OPENED,
  ).then(
    () => 'accepted',
    (error: unknown) => (error as { code: string }).code,
  );

describe('the owner’s step of a deviation', () => {
  it('refuses whoever started the chain, and accepts another owner', async () => {
    const state = await awaitingTheOwner();

    expect(await ownerDecision(state, 'starter')).toBe('SEGREGATION_OF_DUTIES');
    expect(await ownerDecision(state, 'owner')).toBe('accepted');
  });
});
