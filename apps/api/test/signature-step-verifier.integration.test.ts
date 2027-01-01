import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { StepSignatureVerifier } from '../src/modules/signatures/services/step-signature-verifier.js';
import type { SignatureCheck } from '../src/modules/platform/workflow/domain/state.js';
import { harness, newRecord, sign, useSignatureDatabase } from './support/signature-database.js';
import { actor, type ActorContext, IDS, inScope } from './support/workflow-harness.js';

/** The engine's question before a decision carries a signature (ADR-0014 D6). */
useSignatureDatabase();

interface Signed {
  readonly outcome?: string | null;
  readonly kind?: string;
  readonly intent?: string;
  readonly signedAt?: Date;
}

async function signedStep(change: Signed = {}): Promise<SignatureCheck> {
  const step = { instanceId: randomUUID(), stepId: randomUUID(), cycle: 2 };
  const evidence = await sign({
    recordId: await newRecord(),
    signedAt: change.signedAt ?? new Date(),
    // The database holds the columns to the sealed statement.
    tamper: {
      ...(change.kind === undefined ? {} : { kind: change.kind }),
      ...(change.intent === undefined ? {} : { intentCode: change.intent }),
    },
    editStatement: (statement) => {
      statement['context'] = {
        workflowInstanceId: step.instanceId,
        stepId: step.stepId,
        cycle: step.cycle,
        outcome: change.outcome === undefined ? 'approved' : change.outcome,
      };
      if (change.kind !== undefined) statement['kind'] = change.kind;
      if (change.intent !== undefined) {
        statement['intent'] = { ...(statement['intent'] as object), code: change.intent };
      }
    },
  });
  return {
    ...step,
    signatureEventId: evidence.eventId,
    actorId: IDS.userReviewer,
    actorOrganisationId: IDS.orgConsultant,
    actingForId: null,
    outcome: 'approved',
  };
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
    ['a person acted for that the signature does not name', { actingForId: randomUUID() }],
    ['another outcome', { outcome: 'rejected' as const }],
    ['another company of the signer', { actorOrganisationId: IDS.orgContractor }],
  ])('is refused for %s', async (_name, change) => {
    await expect(verify({ ...(await signedStep()), ...change })).rejects.toMatchObject(refused);
  });

  it.each([
    ['no outcome', { outcome: null }],
    ['an acknowledgement', { kind: 'acknowledgement', intent: 'acknowledge_receipt' }],
    ['the intent to reject, on an approval', { intent: 'reject_record' }],
    ['the intent to return, on a rejection', { outcome: 'rejected', intent: 'return_record' }],
  ])('is refused when it was signed with %s', async (_name, signed) => {
    await expect(verify(await signedStep(signed))).rejects.toMatchObject(refused);
  });

  it.each([
    ['rejected', 'reject_record'],
    ['revise_and_resubmit', 'return_record'],
    ['approved_with_comments', 'certify'],
    ['for_information', 'countersign'],
  ] as const)('accepts the outcome %s signed as %s', async (outcome, intent) => {
    const check = await signedStep({ outcome, intent });
    await expect(verify({ ...check, outcome })).resolves.toBeUndefined();
  });

  it('is refused for a company that cannot see the record', async () => {
    await expect(verify(await signedStep(), actor.client)).rejects.toMatchObject(refused);
  });

  it('is refused once it is older than five minutes', async () => {
    // The database takes no signature older than five minutes, so it has to age here.
    const signedAt = new Date(Date.now() - 298_000);
    const step = await signedStep({ signedAt });
    await expect(verify(step)).resolves.toBeUndefined();

    await delay(signedAt.getTime() + 300_500 - Date.now());
    await expect(verify(step)).rejects.toMatchObject(refused);
  });
});
