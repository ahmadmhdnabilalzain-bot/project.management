/** A variation taken to the owner and signed there, through the real routes. */
import type { SignatureChallengeResponse, VariationDetail } from '@pm/contracts';
import { expect } from 'vitest';
import { BASE, call, read, stepUp, submitted, who } from './variation-session.js';

export const signatureOf = (challengeId: string) => ({
  challengeId,
  localeShown: 'en',
  mark: { kind: 'none', sha256: null },
  client: {
    appVersion: '1.0.0',
    platformClass: 'desktop',
    browserFamily: 'chromium',
    osFamily: 'linux',
    installId: 'install-1',
    deviceTime: new Date().toISOString(),
  },
});

export async function openStep(person: typeof who.director, id: string) {
  const { openStep: step } = await read(person, id);
  if (step === null) throw new Error('No open step.');
  return step;
}

/** A variation the consultant has agreed, waiting for the owner. */
export async function awaitingOwner(): Promise<VariationDetail> {
  const sent = await submitted();
  return assess(sent.id);
}

/** The consultant agrees it. */
export async function assess(id: string): Promise<VariationDetail> {
  const step = await openStep(who.consultantQs, id);
  const answer = await call(
    who.consultantQs,
    'POST',
    `${BASE}/workflow/steps/${step.stepId}/decisions`,
    {
      body: { outcome: 'approved' },
      version: step.rowVersion,
    },
  );
  expect(answer.statusCode, answer.body).toBe(200);
  return read(who.director, id);
}

/** The owner signs in again, asks for the challenge and decides with the signature. */
export async function signed(
  variation: VariationDetail,
  outcome: string,
  intentCode: string,
  comment?: string,
): Promise<void> {
  const step = await openStep(who.director, variation.id);
  await stepUp(who.director);
  const said = comment === undefined ? {} : { comment };
  const issued = await call(who.director, 'POST', `${BASE}/signatures/challenges`, {
    body: {
      recordType: 'variation',
      recordId: variation.id,
      stepId: step.stepId,
      intentCode,
      outcome,
      ...said,
    },
    version: variation.rowVersion,
  });
  expect(issued.statusCode, issued.body).toBe(201);
  const { challengeId } = issued.json<SignatureChallengeResponse>();
  const decided = await call(
    who.director,
    'POST',
    `${BASE}/workflow/steps/${step.stepId}/decisions`,
    {
      body: { outcome, ...said, signature: signatureOf(challengeId) },
      version: step.rowVersion,
    },
  );
  expect(decided.statusCode, decided.body).toBe(200);
}
