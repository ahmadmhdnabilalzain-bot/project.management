import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../platform/workflow/index.js';
import { decide, start, type TestDepsOptions } from '../../platform/workflow/domain/testing.js';
import { VARIATION_STEPS } from '../domain/approval.js';
import { DEFAULT_VARIATION_CHAIN } from './variation.chain.js';

const chain = DEFAULT_VARIATION_CHAIN as unknown as WorkflowDefinition;
const { assessment, owner } = VARIATION_STEPS;
/** `both` holds a role on each side of the chain. */
const people: TestDepsOptions = {
  candidates: { [assessment]: ['both', 'assessor'], [owner]: ['both', 'director'] },
};

async function afterAssessmentBy(actorId: string) {
  const { state } = await start(chain, {
    ...people,
    input: { factsPublic: { engineerPresent: true } },
  });
  return (await decide(state, chain, assessment, { actorId }, people)).state;
}

const approvalBy = (actorId: string, state: Awaited<ReturnType<typeof afterAssessmentBy>>) =>
  decide(state, chain, owner, { actorId, signatureEventId: 'signed' }, people).then(
    () => 'accepted',
    (error: unknown) => (error as { code: string }).code,
  );

describe('the two steps of a variation', () => {
  it('are_never_taken_by_one_person', async () => {
    const state = await afterAssessmentBy('both');

    expect(await approvalBy('both', state)).toBe('SEGREGATION_OF_DUTIES');
    expect(await approvalBy('director', state)).toBe('accepted');
  });

  it('leave_the_owner_step_to_whoever_did_not_assess', async () => {
    expect(await approvalBy('both', await afterAssessmentBy('assessor'))).toBe('accepted');
  });
});
