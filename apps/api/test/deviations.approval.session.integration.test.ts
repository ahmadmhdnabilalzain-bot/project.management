/**
 * The assessment and decision of a deviation as signed-in people use it: who starts it, who is
 * offered each step, and that no amount appears on the way. The engine, the decision route and the
 * database are the real ones. The owner's signature cannot be made yet, so the owner's step is
 * shown refused.
 */
import { randomUUID } from 'node:crypto';
import type { DeviationDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import type { Person } from './support/seats.js';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import { ORIGIN } from './support/auth-session-harness.js';
import {
  AMOUNT,
  BASE,
  browserOf,
  call,
  contractId,
  nameOf,
  run,
  seatColleague,
  useVariationWorld,
  WALLED,
  who,
} from './support/variation-session.js';

const DEVIATIONS = `${BASE}/deviations`;

useVariationWorld();

async function read(person: Person, id: string): Promise<DeviationDetail> {
  const response = await call(person, 'GET', `${DEVIATIONS}/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DeviationDetail>();
}

async function raise(extra: object = {}): Promise<string> {
  const response = await call(who.manager, 'POST', DEVIATIONS, {
    body: {
      contractId,
      sourceKind: 'substitution_request',
      titleEn: 'Porcelain tile of another maker',
      lang: 'en',
      category: 'material_substitution',
      severity: 'minor',
      ...extra,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<DeviationDetail>().id;
}

const ASSESSMENT = {
  severity: 'minor',
  affectsAuthorityApproval: false,
  specSectionRef: '09 30 00',
};

async function start(person: Person, id: string, body: object = ASSESSMENT) {
  const { rowVersion } = await read(who.manager, id);
  return call(person, 'POST', `${DEVIATIONS}/${id}/start-assessment`, {
    body,
    version: rowVersion,
  });
}

async function decide(
  person: Person,
  id: string,
  outcome: string,
  step?: DeviationDetail['openStep'],
) {
  const openStep = step ?? (await read(person, id)).openStep;
  if (openStep === null) throw new Error('No open step for this person.');
  const browser = await browserOf(person);
  return browser.request(
    'POST',
    `${BASE}/workflow/steps/${openStep.stepId}/decisions`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      'if-match': `"${String(openStep.rowVersion)}"`,
    },
    undefined,
    // A refusal says why.
    { outcome, ...(outcome === 'approved' ? {} : { comment: 'Not equal to the specified tile.' }) },
  );
}

/** The employer lets its consultant decide a minor finding without cost. */
let lenient = false;
async function consultantMayDecide(): Promise<void> {
  if (lenient) return;
  lenient = true;
  // Delegation cannot be set through the API until a variation can be signed; the chain still
  // follows what the database says, so the stored row is written here.
  await run(
    `insert into contract_approval_policies
       (tenant_id, project_id, contract_id, currency, engineer_authority_minor,
        owner_approval_always, set_by_participant_id)
     select tenant_id, project_id, id, 'AED', 5, false, $2 from contract where id = $1`,
    [contractId, who.finance.participantId],
  );
}

describe('starting an assessment', () => {
  it('is for a consultant of the contract who may review', async () => {
    const id = await raise();
    for (const person of [who.manager, who.director, who.rival, who.consultantQs]) {
      const answer = await start(person, id);
      expect(answer.statusCode, `${nameOf(person)} ${answer.body}`).toBe(403);
    }
    expect((await read(who.manager, id)).status).toBe('raised');
  });

  it('numbers the finding and asks for a clause where none was named', async () => {
    const id = await raise();
    const without = await start(who.designManager, id, {
      severity: 'minor',
      affectsAuthorityApproval: false,
    });
    expect(without.json(), without.body).toMatchObject({ code: 'DEVIATION_BASELINE_REQUIRED' });
    const answer = await start(who.designManager, id);
    expect(answer.statusCode, answer.body).toBe(200);
    const started = answer.json<DeviationDetail>();
    // No policy on the contract: the owner decides.
    expect(started).toMatchObject({ status: 'under_assessment', ownerApprovalRequired: true });
    expect(started.ref).toMatch(/DEV/);
    expect(started.actions).toEqual([]);
    // The log keeps a fingerprint of what was stated before the assessment and after it.
    const audit = await run(
      `select before_hash is not null as before, after_hash is not null as after from audit_event
        where record_id = $1 and action = 'deviation.assessment_started'`,
      [id],
    );
    expect(audit.rows).toEqual([{ before: true, after: true }]);
    const again = await start(who.designManager, id);
    expect(again.json(), again.body).toMatchObject({ code: 'DEVIATION_ALREADY_DECIDED' });
  });
});

describe('the consultant’s step', () => {
  it('is offered to the deciding consultant alone, and accepts a minor finding', async () => {
    await consultantMayDecide();
    const id = await raise();
    await start(who.resident, id);
    const { openStep, ownerApprovalRequired } = await read(who.designManager, id);
    expect(ownerApprovalRequired).toBe(false);
    expect(openStep).not.toBeNull();
    for (const person of [who.manager, who.director, who.resident, who.consultantQs, who.rival]) {
      expect((await read(person, id)).openStep, nameOf(person)).toBeNull();
      const answer = await decide(person, id, 'approved', openStep);
      expect([403, 404], `${nameOf(person)} ${answer.body}`).toContain(answer.statusCode);
    }
    const answer = await decide(who.designManager, id, 'approved');
    expect(answer.statusCode, answer.body).toBe(200);
    expect((await read(who.manager, id)).status).toBe('accepted');
  });

  it('refuses a change, which ends it', async () => {
    const id = await raise();
    await start(who.designManager, id);
    const answer = await decide(who.designManager, id, 'rejected');
    expect(answer.statusCode, answer.body).toBe(200);
    expect((await read(who.manager, id)).status).toBe('rejected');
    const stored = await run(
      `select decision, decided_at is not null as dated from deviations where id = $1`,
      [id],
    );
    expect(stored.rows).toEqual([{ decision: 'rejected_rework', dated: true }]);
  });
});

describe('a deviation with a cost', () => {
  it('goes to the owner, who cannot approve it without a signature', async () => {
    await consultantMayDecide();
    const id = await raise();
    const costUrl = `${BASE}/contracts/${contractId}/deviations/${id}/commercial`;
    const priced = await call(who.manager, 'PUT', costUrl, {
      body: {
        currency: 'AED',
        costImpactMinor: AMOUNT,
        contractorShareMinor: null,
        notes: '',
      },
    });
    expect(priced.statusCode, priced.body).toBe(200);
    await start(who.designManager, id);
    const agreed = await decide(who.designManager, id, 'approved');
    expect(agreed.statusCode, agreed.body).toBe(200);
    expect(await read(who.manager, id)).toMatchObject({ status: 'awaiting_owner' });
    for (const name of WALLED) {
      expect(JSON.stringify(await read(who[name], id))).not.toContain(String(AMOUNT));
    }
    const unsigned = await decide(who.director, id, 'approved');
    expect(unsigned.json(), unsigned.body).toMatchObject({ code: 'SIGNATURE_REQUIRED' });
    expect((await read(who.manager, id)).status).toBe('awaiting_owner');
    const events = await run(`select payload::text as body from outbox_event`);
    expect(JSON.stringify(events.rows)).not.toContain(String(AMOUNT));
  });
});

describe('the person who raised a finding', () => {
  it('does not decide on it', async () => {
    const raised = await call(who.designManager, 'POST', DEVIATIONS, {
      body: {
        contractId,
        sourceKind: 'technical_query',
        titleEn: 'Answer that changes the screed',
        lang: 'en',
        category: 'method',
        severity: 'minor',
      },
    });
    expect(raised.statusCode, raised.body).toBe(201);
    const { id } = raised.json<DeviationDetail>();
    const answer = await start(who.resident, id);
    // The only consultant who may decide raised it.
    expect(answer.json(), answer.body).toMatchObject({ code: 'DEVIATION_REVIEWER_MISSING' });
    expect((await read(who.manager, id)).status).toBe('raised');
  });
});

describe('a contract whose only consultant is a PMC', () => {
  it('has its finding assessed by that company, which can decide what it is offered', async () => {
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
    const id = await raise({ contractId: made.json<{ id: string }>().id });
    const started = await start(who.resident, id);
    expect(started.statusCode, started.body).toBe(200);
    const answer = await decide(who.designManager, id, 'approved');
    expect(answer.statusCode, answer.body).toBe(200);
    expect((await read(who.manager, id)).status).toBe('awaiting_owner');
  });

  const COST = { currency: 'AED', costImpactMinor: AMOUNT, contractorShareMinor: null, notes: '' };
  const price = (id: string) =>
    call(who.manager, 'PUT', `${BASE}/contracts/${contractId}/deviations/${id}/commercial`, {
      body: COST,
    });
  async function expectChains(id: string, chains: number): Promise<void> {
    const found = await run(
      `select count(*)::int as chains from workflow_instance where record_id = $1`,
      [id],
    );
    expect(found.rows).toEqual([{ chains }]);
  }

  it('starts the chain again, with the owner’s step, when the first cost arrives', async () => {
    await consultantMayDecide();
    const id = await raise();
    await start(who.designManager, id);
    const before = await read(who.designManager, id);
    expect(before.ownerApprovalRequired).toBe(false);

    const priced = await price(id);
    expect(priced.statusCode, priced.body).toBe(200);

    expect(await read(who.manager, id)).toMatchObject({
      status: 'under_assessment',
      hasCost: true,
      ownerApprovalRequired: true,
    });
    const stale = await decide(who.designManager, id, 'approved', before.openStep);
    expect(stale.statusCode, stale.body).toBe(409);
    const agreed = await decide(who.designManager, id, 'approved');
    expect(agreed.statusCode, agreed.body).toBe(200);
    expect((await read(who.manager, id)).status).toBe('awaiting_owner');
    await expectChains(id, 2);
  });

  it('keeps the chain that already has the owner’s step', async () => {
    const id = await raise({ severity: 'critical' });
    await start(who.designManager, id, { ...ASSESSMENT, severity: 'critical' });
    const priced = await price(id);
    expect(priced.statusCode, priced.body).toBe(200);
    await expectChains(id, 1);
  });
});

describe('a delegate who raised the finding', () => {
  it('does not decide it in the name of the one who may', async () => {
    const decider = await seatColleague(who.certifier, 'lead_consultant_design_manager');
    const raised = await call(who.designManager, 'POST', DEVIATIONS, {
      body: {
        contractId,
        sourceKind: 'technical_query',
        titleEn: 'Answer that changes the waterproofing',
        lang: 'en',
        category: 'method',
        severity: 'minor',
      },
    });
    expect(raised.statusCode, raised.body).toBe(201);
    const { id } = raised.json<DeviationDetail>();
    const day = dubaiDateOf(new Date());
    const handed = await call(decider, 'POST', `${BASE}/workflow/delegations`, {
      body: { delegateUserId: who.designManager.userId, startsOn: day, endsOn: day },
    });
    expect(handed.statusCode, handed.body).toBe(201);
    const started = await start(who.resident, id);
    expect(started.statusCode, started.body).toBe(200);

    const own = await decide(who.designManager, id, 'approved', (await read(decider, id)).openStep);
    expect(own.statusCode, own.body).toBe(403);
    expect((await read(who.manager, id)).status).toBe('under_assessment');
    // The one who may still decides.
    const answer = await decide(decider, id, 'rejected');
    expect(answer.statusCode, answer.body).toBe(200);
  });
});
