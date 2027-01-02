/**
 * The owner approves a deviation with the product's own signature: real sessions, a fresh sign-in,
 * the challenge route, the decision route and the check routes. Only the identity provider stands in.
 * The evidence is read by the parties, and the cost stays with the signer's company.
 */
import { randomBytes } from 'node:crypto';
import type {
  DeviationDetail,
  SignatureChallengeResponse,
  SignatureVerification,
} from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  AMOUNT,
  BASE,
  call,
  contractId,
  run,
  stepUp,
  useVariationWorld,
  who,
} from './support/variation-session.js';

const DEVIATIONS = `${BASE}/deviations`;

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

async function read(person: typeof who.director, id: string): Promise<DeviationDetail> {
  const response = await call(person, 'GET', `${DEVIATIONS}/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DeviationDetail>();
}

async function decide(person: typeof who.director, id: string, signature?: object) {
  const { openStep: step } = await read(person, id);
  if (step === null) throw new Error('No open step.');
  return call(person, 'POST', `${BASE}/workflow/steps/${step.stepId}/decisions`, {
    body: { outcome: 'approved', ...(signature === undefined ? {} : { signature }) },
    version: step.rowVersion,
  });
}

/** A deviation with a cost, agreed by the consultant and waiting for the owner. */
async function awaitingOwner(): Promise<string> {
  const raised = await call(who.manager, 'POST', DEVIATIONS, {
    body: {
      contractId,
      sourceKind: 'substitution_request',
      titleEn: 'Porcelain tile of another maker',
      lang: 'en',
      category: 'material_substitution',
      severity: 'minor',
    },
  });
  expect(raised.statusCode, raised.body).toBe(201);
  const { id } = raised.json<DeviationDetail>();
  const priced = await call(
    who.manager,
    'PUT',
    `${BASE}/contracts/${contractId}/deviations/${id}/commercial`,
    {
      body: { currency: 'AED', costImpactMinor: AMOUNT, contractorShareMinor: null, notes: '' },
    },
  );
  expect(priced.statusCode, priced.body).toBe(200);
  const { rowVersion } = await read(who.designManager, id);
  const started = await call(who.designManager, 'POST', `${DEVIATIONS}/${id}/start-assessment`, {
    body: { severity: 'minor', affectsAuthorityApproval: false, specSectionRef: '09 30 00' },
    version: rowVersion,
  });
  expect(started.statusCode, started.body).toBe(200);
  const agreed = await decide(who.designManager, id);
  expect(agreed.statusCode, agreed.body).toBe(200);
  return id;
}

const challengeFor = async (person: typeof who.director, id: string) => {
  const { openStep: step, rowVersion } = await read(who.director, id);
  if (step === null) throw new Error('No open step.');
  return call(person, 'POST', `${BASE}/signatures/challenges`, {
    body: {
      recordType: 'deviation',
      recordId: id,
      stepId: step.stepId,
      intentCode: 'approve_record',
      outcome: 'approved',
    },
    version: rowVersion,
  });
};

describe('the owner signs a deviation', () => {
  it('approves it, and the raising company checks the signature without seeing the cost', async () => {
    const id = await awaitingOwner();
    await stepUp(who.director);
    const issued = await challengeFor(who.director, id);
    expect(issued.statusCode, issued.body).toBe(201);
    const { challengeId } = issued.json<SignatureChallengeResponse>();

    const decided = await decide(who.director, id, signatureOf(challengeId));

    expect(decided.statusCode, decided.body).toBe(200);
    expect((await read(who.manager, id)).status).toBe('accepted');
    const { rows } = await run(`select id from signature_event where record_id = $1`, [id]);
    expect(rows).toHaveLength(1);
    const signatureId = (rows[0] as { id: string }).id;
    const manager = await call(who.manager, 'POST', `${BASE}/signatures/${signatureId}/verify`);
    expect(manager.statusCode, manager.body).toBe(200);
    expect(manager.json<SignatureVerification>().verdict).toBe('valid');
    expect(manager.body).not.toContain(String(AMOUNT));
    const evidence = `${BASE}/signatures/${signatureId}/evidence-bundle`;
    expect((await call(who.manager, 'GET', evidence)).statusCode).toBe(403);
    // A company that is not on the contract is not told that there is such a signature.
    const rival = await call(who.rival, 'POST', `${BASE}/signatures/${signatureId}/verify`);
    expect([403, 404], rival.body).toContain(rival.statusCode);
  });

  it('gives no challenge to a company that does not decide', async () => {
    const id = await awaitingOwner();
    await stepUp(who.manager);

    const contractor = await challengeFor(who.manager, id);

    expect([403, 404], contractor.body).toContain(contractor.statusCode);
  });
});
