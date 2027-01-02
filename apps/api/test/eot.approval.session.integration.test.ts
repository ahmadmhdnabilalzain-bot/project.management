/**
 * The approval chain of a claim for time as signed-in people use it: the consultant states the days
 * and approves, the owner accepts and the completion date moves. The engine, the decision route,
 * the ledger and the database are the real ones. Only the signature is stood in for, as for a
 * variation: signing a claim cannot be done in the product yet.
 */
import { randomUUID } from 'node:crypto';
import type { ContractDatesView, EotClaimDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { WORKFLOW_SIGNATURE_VERIFIER } from '../src/modules/platform/workflow/workflow.tokens.js';
import { DecisionSigning } from '../src/modules/signatures/services/decision-signing.js';
import { ORIGIN } from './support/auth-session-harness.js';
import { seatsOn, type Person } from './support/seats.js';
import {
  BASE,
  priceUrl,
  priceBody,
  draftBody,
  VARIATIONS,
  browserOf,
  call,
  contractId,
  nameOf,
  PROJECT,
  run,
  submitted,
  TENANT,
  useVariationWorld,
  who,
} from './support/variation-session.js';

const signing = { accepts: true };

useVariationWorld((builder) => {
  builder
    .overrideProvider(DecisionSigning)
    .useValue({
      prepare: () => Promise.resolve(),
      authenticate: () => Promise.resolve({ sidHash: 'test' }),
      commit: () => Promise.resolve({ id: randomUUID() }),
      recordAudit: () => Promise.resolve(),
    })
    .overrideProvider(WORKFLOW_SIGNATURE_VERIFIER)
    .useValue({
      verify: () =>
        signing.accepts ? Promise.resolve() : Promise.reject(new Error('No signature on record.')),
    });
});

const CLAIMS = `${BASE}/eot-claims`;

const SIGNATURE = {
  challengeId: randomUUID(),
  localeShown: 'en',
  mark: { kind: 'none', sha256: null },
  client: {
    appVersion: '1.0.0',
    platformClass: 'desktop',
    browserFamily: 'test',
    osFamily: 'test',
    installId: 'test',
    deviceTime: '2026-12-23T10:00:00.000Z',
  },
};

async function read(person: Person, id: string): Promise<EotClaimDetail> {
  const response = await call(person, 'GET', `${CLAIMS}/${id}`);
  expect(response.statusCode, `${nameOf(person)} ${response.body}`).toBe(200);
  return response.json<EotClaimDetail>();
}

async function submit(id: string) {
  const { rowVersion } = await read(who.surveyor, id);
  return call(who.surveyor, 'POST', `${CLAIMS}/${id}/submit`, { version: rowVersion });
}

async function inReview(days = 14): Promise<EotClaimDetail> {
  const basis = await submitted();
  const created = await call(who.surveyor, 'POST', CLAIMS, {
    body: {
      contractId,
      titleEn: 'Late access to the substation',
      causeParty: 'owner',
      daysClaimed: days,
      variationLinks: [{ variationId: basis.id }],
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  const answer = await submit(created.json<EotClaimDetail>().id);
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<EotClaimDetail>();
}

async function determine(person: Person, id: string, daysDetermined: number) {
  const { rowVersion } = await read(who.surveyor, id);
  return call(person, 'PUT', `${CLAIMS}/${id}/determination`, {
    body: { daysDetermined },
    version: rowVersion,
  });
}

async function decide(
  person: Person,
  id: string,
  outcome: string,
  { comment, signed }: { comment?: string; signed?: boolean } = {},
) {
  const { openStep } = await read(person, id);
  if (openStep === null) throw new Error(`No open step for ${nameOf(person)}.`);
  const browser = await browserOf(person);
  return browser.request(
    'POST',
    `${BASE}/workflow/steps/${openStep.stepId}/decisions`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'if-match': `"${String(openStep.rowVersion)}"`,
      'idempotency-key': `"${randomUUID()}"`,
    },
    undefined,
    {
      outcome,
      ...(comment === undefined ? {} : { comment }),
      ...(signed === true ? { signature: SIGNATURE } : {}),
    },
  );
}

/** A claim the consultant determined and approved: it waits for the owner. */
async function withOwner(days: number): Promise<string> {
  const { id } = await inReview();
  expect((await determine(who.consultantQs, id, days)).statusCode).toBe(200);
  const answer = await decide(who.consultantQs, id, 'approved');
  expect(answer.statusCode, answer.body).toBe(200);
  return id;
}

async function dates(): Promise<ContractDatesView> {
  const response = await call(who.finance, 'GET', `${BASE}/contracts/${contractId}/dates`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<ContractDatesView>();
}

async function setCompletionDate(): Promise<void> {
  if ((await dates()).lastSeq > 0) return;
  const contract = await call(who.finance, 'GET', `${BASE}/contracts/${contractId}`);
  const response = await call(who.finance, 'POST', `${BASE}/contracts/${contractId}/dates`, {
    body: { kind: 'initial', dateAfter: '2028-06-30', reason: 'As the contract states.' },
    version: contract.json<{ rowVersion: number }>().rowVersion,
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
}

describe('the consultant’s step', () => {
  it('opens at submission, for the consultant who may review', async () => {
    const sent = await inReview();
    expect(sent).toMatchObject({ status: 'under_assessment', actions: [], openStep: null });
    expect((await read(who.consultantQs, sent.id)).openStep).not.toBeNull();
    for (const person of [who.surveyor, who.director, who.representative]) {
      expect((await read(person, sent.id)).openStep, nameOf(person)).toBeNull();
    }
  });

  it('takes the figure from that consultant alone, and shows it to nobody else yet', async () => {
    const { id } = await inReview();
    for (const person of [who.surveyor, who.manager, who.director, who.representative, who.rival]) {
      const answer = await determine(person, id, 3);
      expect(answer.statusCode, `${nameOf(person)} ${answer.body}`).toBe(403);
    }
    const outOfRange = await determine(who.consultantQs, id, -1);
    expect(outOfRange.json(), outOfRange.body).toMatchObject({ code: 'EOT_DAYS_INVALID' });
    const answer = await determine(who.consultantQs, id, 9);
    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json()).toMatchObject({ daysDetermined: 9 });
    for (const person of [who.surveyor, who.director]) {
      expect((await read(person, id)).daysDetermined, nameOf(person)).toBeNull();
    }
  });

  it('takes no figure from a consultant who joined after the step opened', async () => {
    const { id } = await inReview();
    const late = await seatsOn(run, TENANT).colleague(
      PROJECT,
      who.certifier,
      'consultant_quantity_surveyor',
    );
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
        where project_member_id = (select id from project_members where user_id = $1)`,
      [late.userId],
    );
    const answer = await determine(late, id, 3);
    expect(answer.statusCode, answer.body).toBe(403);
  });

  it('takes no figure once the claim has left the consultant', async () => {
    const id = await withOwner(2);
    const answer = await determine(who.consultantQs, id, 5);
    expect(answer.json(), answer.body).toMatchObject({ code: 'EOT_NOT_EDITABLE' });
  });

  it('is not approved without a figure', async () => {
    const { id } = await inReview();
    const answer = await decide(who.consultantQs, id, 'approved');
    expect(answer.json(), answer.body).toMatchObject({ code: 'EOT_DETERMINATION_REQUIRED' });
    expect((await read(who.surveyor, id)).status).toBe('under_assessment');
  });

  it('sends a claim back without a figure, and it comes again under its number', async () => {
    const sent = await inReview();
    await determine(who.consultantQs, sent.id, 5);
    const back = await decide(who.consultantQs, sent.id, 'revise_and_resubmit', {
      comment: 'Show the programme.',
    });
    expect(back.statusCode, back.body).toBe(200);
    const returned = await read(who.surveyor, sent.id);
    expect(returned).toMatchObject({
      status: 'returned',
      daysDetermined: null,
      actions: ['edit', 'submit'],
    });
    const changed = await call(who.surveyor, 'PATCH', `${CLAIMS}/${sent.id}`, {
      body: { daysClaimed: 12 },
      version: returned.rowVersion,
    });
    expect(changed.statusCode, changed.body).toBe(200);
    const again = await submit(sent.id);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toMatchObject({ ref: sent.ref, status: 'under_assessment' });
    expect((await read(who.consultantQs, sent.id)).openStep).not.toBeNull();
  });
});

describe('a step of a claim', () => {
  it('is decided by nobody but the one it is offered to', async () => {
    const id = await withOwner(2);
    const { openStep } = await read(who.director, id);
    if (openStep === null) throw new Error('No open step for the owner.');
    for (const person of [who.surveyor, who.consultantQs, who.representative, who.rival]) {
      expect((await read(who.surveyor, id)).openStep, nameOf(person)).toBeNull();
      const browser = await browserOf(person);
      const answer = await browser.request(
        'POST',
        `${BASE}/workflow/steps/${openStep.stepId}/decisions`,
        {
          'x-pm-csrf': '1',
          origin: ORIGIN,
          'if-match': `"${String(openStep.rowVersion)}"`,
          'idempotency-key': `"${randomUUID()}"`,
        },
        undefined,
        { outcome: 'approved', signature: SIGNATURE },
      );
      expect([403, 404], `${nameOf(person)} ${answer.body}`).toContain(answer.statusCode);
    }
    expect((await read(who.surveyor, id)).status).toBe('awaiting_owner');
  });
});

describe('the owner’s step', () => {
  it('opens with the determined days, and is refused without a signature', async () => {
    const id = await withOwner(9);
    const claim = await read(who.surveyor, id);
    expect(claim).toMatchObject({ status: 'awaiting_owner', daysDetermined: 9 });
    const unsigned = await decide(who.director, id, 'approved');
    expect(unsigned.json(), unsigned.body).toMatchObject({ code: 'SIGNATURE_REQUIRED' });
    expect((await read(who.surveyor, id)).status).toBe('awaiting_owner');
  });

  it('accepts nothing while no completion date is recorded', async () => {
    expect((await dates()).lastSeq).toBe(0);
    const id = await withOwner(4);
    const answer = await decide(who.director, id, 'approved', { signed: true });
    expect(answer.json(), answer.body).toMatchObject({ code: 'CONTRACT_DATE_NOT_SET' });
    expect(await read(who.surveyor, id)).toMatchObject({
      status: 'awaiting_owner',
      daysAccepted: null,
    });
  });

  it('accepts the days and moves the completion date in the same step', async () => {
    await setCompletionDate();
    const before = await dates();
    const id = await withOwner(9);
    const answer = await decide(who.director, id, 'approved', { signed: true });
    expect(answer.statusCode, answer.body).toBe(200);
    const done = await read(who.surveyor, id);
    expect(done).toMatchObject({
      status: 'accepted',
      daysDetermined: 9,
      daysAccepted: 9,
      actions: [],
      openStep: null,
    });
    expect(done.decidedAt).not.toBeNull();
    const after = await dates();
    expect(after.lastSeq).toBe(before.lastSeq + 1);
    const ledger = await run(
      `select kind, days_delta, reason from contract_date_entries where eot_claim_id = $1`,
      [id],
    );
    expect(ledger.rows).toEqual([{ kind: 'eot_accepted', days_delta: 9, reason: done.ref }]);
  });

  it('accepts no days without moving the date', async () => {
    await setCompletionDate();
    const before = await dates();
    const id = await withOwner(0);
    const answer = await decide(who.director, id, 'approved', { signed: true });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await read(who.surveyor, id)).toMatchObject({ status: 'accepted', daysAccepted: 0 });
    expect((await dates()).lastSeq).toBe(before.lastSeq);
  });

  it('refuses a claim, keeping what the consultant determined', async () => {
    const id = await withOwner(9);
    const answer = await decide(who.director, id, 'rejected', {
      comment: 'Not a ground.',
      signed: true,
    });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await read(who.surveyor, id)).toMatchObject({
      status: 'rejected',
      daysDetermined: 9,
      daysAccepted: null,
    });
  });
});

describe('a contract whose only consultant is a PMC', () => {
  it('has its claim determined by that company', async () => {
    const made = await call(who.finance, 'POST', `${BASE}/contracts`, {
      body: {
        kind: 'main',
        reference: 'ORD-PMC',
        parties: [
          { participantId: who.finance.participantId, role: 'employer' },
          { participantId: who.surveyor.participantId, role: 'contractor' },
          { participantId: who.certifier.participantId, role: 'pmc' },
        ],
      },
    });
    expect(made.statusCode, made.body).toBe(201);
    const contract = made.json<{ id: string }>().id;
    const variation = await call(who.surveyor, 'POST', VARIATIONS, {
      body: draftBody({ contractId: contract }),
    });
    expect(variation.statusCode, variation.body).toBe(201);
    const basis = variation.json<{ id: string; rowVersion: number }>();
    const priced = await call(who.surveyor, 'PUT', priceUrl(basis.id, contract), {
      body: priceBody(),
    });
    expect(priced.statusCode, priced.body).toBe(200);
    const sent = await call(who.surveyor, 'GET', `${VARIATIONS}/${basis.id}`);
    const raised = await call(who.surveyor, 'POST', `${VARIATIONS}/${basis.id}/submit`, {
      version: sent.json<{ rowVersion: number }>().rowVersion,
    });
    expect(raised.statusCode, raised.body).toBe(200);
    const created = await call(who.surveyor, 'POST', CLAIMS, {
      body: {
        contractId: contract,
        titleEn: 'Late access under the PMC',
        causeParty: 'owner',
        daysClaimed: 5,
        variationLinks: [{ variationId: basis.id }],
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json<EotClaimDetail>();
    const submission = await submit(id);
    expect(submission.statusCode, submission.body).toBe(200);
    const stated = await determine(who.consultantQs, id, 4);
    expect(stated.statusCode, stated.body).toBe(200);
    const answer = await decide(who.consultantQs, id, 'approved');
    expect(answer.statusCode, answer.body).toBe(200);
    expect((await read(who.surveyor, id)).status).toBe('awaiting_owner');
  });
});

// Last: it takes the consultant's reviewers out of the project.
describe('a submission with no consultant to assess it', () => {
  it('is refused whole, and the claim stays a draft', async () => {
    const basis = await submitted();
    await run(
      `update project_member_roles set role_key = 'resident_engineer'
        where role_key in ('consultant_quantity_surveyor', 'certifier', 'cost_consultant')`,
    );
    const created = await call(who.surveyor, 'POST', CLAIMS, {
      body: {
        contractId,
        titleEn: 'Nobody to read it',
        causeParty: 'owner',
        daysClaimed: 3,
        variationLinks: [{ variationId: basis.id }],
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json<EotClaimDetail>();
    const answer = await submit(id);
    expect(answer.json(), answer.body).toMatchObject({ code: 'EOT_REVIEWER_MISSING' });
    expect(await read(who.surveyor, id)).toMatchObject({ status: 'draft', ref: null });
  });
});
