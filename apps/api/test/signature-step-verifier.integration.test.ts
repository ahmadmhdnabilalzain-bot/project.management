import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { StepSignatureVerifier } from '../src/modules/signatures/services/step-signature-verifier.js';
import type { SignatureCheck } from '../src/modules/platform/workflow/domain/state.js';
import { harness, newRecord, sign, useSignatureDatabase } from './support/signature-database.js';
import { actor, type ActorContext, IDS, inScope } from './support/workflow-harness.js';

/** The engine's question before a decision carries a signature (ADR-0014 D6). */
useSignatureDatabase();

async function signedStep(signedAt = new Date()) {
  const step = { instanceId: randomUUID(), stepId: randomUUID(), cycle: 2 };
  const evidence = await sign({
    recordId: await newRecord(),
    signedAt,
    editStatement: (statement) => {
      statement['context'] = {
        workflowInstanceId: step.instanceId,
        stepId: step.stepId,
        cycle: step.cycle,
        outcome: 'approve',
      };
    },
  });
  return { ...step, signatureEventId: evidence.eventId, actorId: IDS.userReviewer };
}

const verify = (check: SignatureCheck, who: ActorContext = actor.reviewer) =>
  inScope(harness, who, (tx) => new StepSignatureVerifier().verify(tx, check));

const refused = { code: 'REFERENCE_INVALID', status: 422 };

describe('a signature on a step decision', () => {
  it("is accepted for its signer's own step, instance and cycle", async () => {
    await expect(verify(await signedStep())).resolves.toBeUndefined();
  });

  it.each([
    ['another person', { actorId: IDS.userReviewer2 }],
    ['another instance', { instanceId: randomUUID() }],
    ['another step', { stepId: randomUUID() }],
    ['another cycle', { cycle: 1 }],
    ['an unknown signature', { signatureEventId: randomUUID() }],
  ])('is refused for %s', async (_name, change) => {
    await expect(verify({ ...(await signedStep()), ...change })).rejects.toMatchObject(refused);
  });

  it('is refused for a company that cannot see the record', async () => {
    await expect(verify(await signedStep(), actor.client)).rejects.toMatchObject(refused);
  });

  it('is refused once it is older than five minutes', async () => {
    const check = await signedStep(new Date(Date.now() - 299_000));
    await expect(verify(check)).resolves.toBeUndefined();

    await new Promise((done) => setTimeout(done, 1_500));

    await expect(verify(check)).rejects.toMatchObject(refused);
  });
});
