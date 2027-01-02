/**
 * The owner approves a variation with the product's own signature: real sessions, a fresh sign-in,
 * the challenge route, the decision route and the check routes. Only the identity provider stands in.
 * The evidence is read by every party of the project, and the price stays with the signer's company.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type {
  SignatureChallengeResponse,
  SignatureVerification,
  VariationDetail,
} from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { seatsOn } from './support/seats.js';
import {
  BASE,
  call,
  command,
  price,
  PROJECT,
  read,
  run,
  stepUp,
  submitted,
  TENANT,
  useVariationWorld,
  who,
} from './support/variation-session.js';

useVariationWorld(undefined, {
  CRYPTO_KEY_PROVIDER: 'development',
  CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
});

const signatureOf = (challengeId: string) => ({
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

async function openStep(person: typeof who.director, id: string) {
  const { openStep: step } = await read(person, id);
  if (step === null) throw new Error('No open step.');
  return step;
}

/** A variation the consultant has agreed, waiting for the owner. */
async function awaitingOwner(): Promise<VariationDetail> {
  const sent = await submitted();
  return assess(sent.id);
}

/** The consultant agrees it. */
async function assess(id: string): Promise<VariationDetail> {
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
async function signed(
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

const count = async (table: string, recordId: string): Promise<number> => {
  const { rows } = await run(`select count(*)::int as n from ${table} where record_id = $1`, [
    recordId,
  ]);
  return (rows[0] as { n: number }).n;
};

describe('the owner signs an approval', () => {
  it('refuses a challenge before the fresh sign-in, and one from a company that does not decide', async () => {
    const variation = await awaitingOwner();
    const step = await openStep(who.director, variation.id);
    const body = {
      recordType: 'variation',
      recordId: variation.id,
      stepId: step.stepId,
      intentCode: 'approve_record',
      outcome: 'approved',
    };
    await stepUp(who.manager);
    const contractor = await call(who.manager, 'POST', `${BASE}/signatures/challenges`, {
      body,
      version: variation.rowVersion,
    });
    expect([403, 404], contractor.body).toContain(contractor.statusCode);
    const early = await call(who.director, 'POST', `${BASE}/signatures/challenges`, {
      body,
      version: variation.rowVersion,
    });
    expect(early.statusCode, early.body).toBe(401);
    expect(early.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
  });

  it('approves the variation, and the raising company checks the signature as intact', async () => {
    const variation = await awaitingOwner();
    const step = await openStep(who.director, variation.id);
    await stepUp(who.director);
    const issued = await call(who.director, 'POST', `${BASE}/signatures/challenges`, {
      body: {
        recordType: 'variation',
        recordId: variation.id,
        stepId: step.stepId,
        intentCode: 'approve_record',
        outcome: 'approved',
      },
      version: variation.rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    const challenge = issued.json<SignatureChallengeResponse>();
    expect(challenge).toMatchObject({ ref: variation.ref, outcome: 'approved' });

    const decided = await call(
      who.director,
      'POST',
      `${BASE}/workflow/steps/${step.stepId}/decisions`,
      {
        body: { outcome: 'approved', signature: signatureOf(challenge.challengeId) },
        version: step.rowVersion,
        key: randomUUID(),
      },
    );
    expect(decided.statusCode, decided.body).toBe(200);
    expect((await read(who.director, variation.id)).status).toBe('approved');
    expect(await count('signature_event', variation.id)).toBe(1);
    expect(await count('grt_signature_event', variation.id)).toBe(0);

    const { rows } = await run(`select id from signature_event where record_id = $1`, [
      variation.id,
    ]);
    const signatureId = (rows[0] as { id: string }).id;
    const checked = await call(who.director, 'POST', `${BASE}/signatures/${signatureId}/verify`);
    // A director signs and holds no right to check (the role catalogue).
    expect([403, 404], checked.body).toContain(checked.statusCode);
    const manager = await call(who.manager, 'POST', `${BASE}/signatures/${signatureId}/verify`);
    expect(manager.statusCode, manager.body).toBe(200);
    const result = manager.json<SignatureVerification>();
    expect(result.findings.map((finding) => finding.code)).toEqual(['PRIVATE_DETAILS_NOT_SHOWN']);
    expect(result.verdict).toBe('valid');
    // The evidence file holds the signer's login identifiers: another company does not get it.
    const evidence = `${BASE}/signatures/${signatureId}/evidence-bundle`;
    const other = await call(who.manager, 'GET', evidence);
    expect(other.statusCode, other.body).toBe(403);
    // A company that is not on the contract reads the register and not this.
    const rival = await call(who.rival, 'POST', `${BASE}/signatures/${signatureId}/verify`);
    expect([403, 404], rival.body).toContain(rival.statusCode);
  });

  it('takes no other outcome and no other comment than the ones the challenge was for', async () => {
    const variation = await awaitingOwner();
    const step = await openStep(who.director, variation.id);
    await stepUp(who.director);
    const issued = await call(who.director, 'POST', `${BASE}/signatures/challenges`, {
      body: {
        recordType: 'variation',
        recordId: variation.id,
        stepId: step.stepId,
        intentCode: 'approve_record',
        outcome: 'approved',
        comment: 'As priced.',
      },
      version: variation.rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    const signature = signatureOf(issued.json<SignatureChallengeResponse>().challengeId);
    const decide = (body: object) =>
      call(who.director, 'POST', `${BASE}/workflow/steps/${step.stepId}/decisions`, {
        body: { ...body, signature },
        version: step.rowVersion,
      });

    for (const other of [
      { outcome: 'rejected', comment: 'As priced.' },
      { outcome: 'approved', comment: 'Not as priced.' },
      { outcome: 'approved' },
    ]) {
      const refused = await decide(other);
      expect(refused.statusCode, refused.body).toBeGreaterThanOrEqual(400);
      expect(refused.statusCode, refused.body).toBeLessThan(500);
    }
    expect(await count('signature_event', variation.id)).toBe(0);
    const asSigned = await decide({ outcome: 'approved', comment: 'As priced.' });
    expect(asSigned.statusCode, asSigned.body).toBe(200);
  });

  it('signs no step of another record, and answers no company off the contract', async () => {
    const variation = await awaitingOwner();
    const other = await awaitingOwner();
    const step = await openStep(who.director, other.id);
    await stepUp(who.director);
    const crossed = await call(who.director, 'POST', `${BASE}/signatures/challenges`, {
      body: {
        recordType: 'variation',
        recordId: variation.id,
        stepId: step.stepId,
        intentCode: 'approve_record',
        outcome: 'approved',
      },
      version: variation.rowVersion,
    });
    expect(crossed.statusCode, crossed.body).toBe(422);
    expect(crossed.json()).toMatchObject({ code: 'REFERENCE_INVALID' });

    const issued = await call(who.director, 'POST', `${BASE}/signatures/challenges`, {
      body: {
        recordType: 'variation',
        recordId: other.id,
        stepId: step.stepId,
        intentCode: 'approve_record',
        outcome: 'approved',
      },
      version: other.rowVersion,
    });
    const decided = await call(
      who.director,
      'POST',
      `${BASE}/workflow/steps/${step.stepId}/decisions`,
      {
        body: {
          outcome: 'approved',
          signature: signatureOf(issued.json<SignatureChallengeResponse>().challengeId),
        },
        version: step.rowVersion,
      },
    );
    expect(decided.statusCode, decided.body).toBe(200);
    // The rival may check signatures of its own records, and is not on this contract.
    const outsider = await seatsOn(run, TENANT).colleague(PROJECT, who.rival, 'project_manager');
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
        where project_member_id = (select id from project_members where user_id = $1)`,
      [outsider.userId],
    );
    const { rows } = await run(`select id from signature_event where record_id = $1`, [other.id]);
    const checked = await call(
      outsider,
      'POST',
      `${BASE}/signatures/${(rows[0] as { id: string }).id}/verify`,
    );
    expect(checked.statusCode, checked.body).toBe(404);
  });

  it('still checks the signature of an earlier round after the record came back', async () => {
    const variation = await awaitingOwner();
    await signed(variation, 'revise_and_resubmit', 'return_record', 'Show the quantities.');
    await price(variation.id, 400_000, 1);
    const again = await command(who.surveyor, variation.id, 'submit');
    expect(again.statusCode, again.body).toBe(200);
    await signed(await assess(variation.id), 'approved', 'approve_record');

    const { rows } = await run(`select id from signature_event where record_id = $1`, [
      variation.id,
    ]);
    expect(rows).toHaveLength(2);
    for (const { id } of rows as { id: string }[]) {
      const checked = await call(who.manager, 'POST', `${BASE}/signatures/${id}/verify`);
      expect(checked.statusCode, checked.body).toBe(200);
      expect(checked.json<SignatureVerification>().verdict).toBe('valid');
    }
  });
});
