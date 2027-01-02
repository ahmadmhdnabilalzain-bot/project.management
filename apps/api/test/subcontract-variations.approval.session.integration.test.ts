/**
 * Submission and assessment of a subcontract variation through real sessions. The main contractor
 * submits for its subcontractor (L-061) and another of its people assesses: to every other party
 * there is no record, number or step. The engine, its decision route and the database are real.
 */
import { randomUUID } from 'node:crypto';
import type { SubcontractVariation, SubcontractVariationDetail } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN } from './support/auth-session-harness.js';
import { addParty, insertHeader } from './support/contract-fixtures.js';
import { type Person, seatsOn } from './support/seats.js';
import {
  BASE,
  browserOf,
  call,
  contractId,
  database,
  nameOf,
  PROJECT,
  run,
  TENANT,
  useVariationWorld,
  who,
  type Who,
} from './support/variation-session.js';

useVariationWorld();

const OUTSIDERS: readonly Who[] = [
  'finance',
  'director',
  'representative',
  'certifier',
  'consultantQs',
  'resident',
  'costConsultant',
  'rival',
];
/** Words that occur nowhere else. */
const SENTINEL = 'Soffit lining 4412903';

let subcontractId: string;
let assessor: Person;

const url = (id = '') =>
  `${BASE}/contracts/${subcontractId}/subcontract-variations${id && `/${id}`}`;

beforeAll(async () => {
  const organisationId = randomUUID();
  const participantId = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Lining Co', array['domestic_subcontractor'])`,
    [organisationId, TENANT],
  );
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $4, 'domestic_subcontractor', 'record_only', 'active')`,
    [participantId, TENANT, PROJECT, organisationId],
  );
  subcontractId = randomUUID();
  const scope = { tenantId: TENANT, projectId: PROJECT, participantId: who.surveyor.participantId };
  await database.withScope(scope, async (tx) => {
    await insertHeader(tx, subcontractId, {
      kind: 'subcontract',
      parent: contractId,
    });
    await addParty(tx, subcontractId, who.surveyor.participantId, 'employer');
    await addParty(tx, subcontractId, participantId, 'contractor');
  });
  assessor = await seatsOn(run, TENANT).colleague(PROJECT, who.surveyor, 'commercial_manager');
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [assessor.userId],
  );
}, 240_000);

async function draft(extra: object = {}): Promise<SubcontractVariation> {
  const response = await call(who.surveyor, 'POST', url(), {
    body: {
      titleEn: SENTINEL,
      lang: 'en',
      origin: 'subcontractor_request',
      cause: 'scope_change',
      ...extra,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<SubcontractVariation>();
}

async function read(person: Person, id: string): Promise<SubcontractVariationDetail> {
  const response = await call(person, 'GET', url(id));
  expect(response.statusCode, `${nameOf(person)} ${response.body}`).toBe(200);
  return response.json<SubcontractVariationDetail>();
}

const act = (id: string, action: 'submit' | 'recall' | 'withdraw', version: number) =>
  call(who.surveyor, 'POST', `${url(id)}/${action}`, { version });

async function submitted(): Promise<SubcontractVariationDetail> {
  const made = await draft();
  const response = await act(made.id, 'submit', made.rowVersion);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubcontractVariationDetail>();
}

async function decideStep(
  person: Person,
  step: { stepId: string; rowVersion: number },
  outcome: string,
  comment?: string,
) {
  const browser = await browserOf(person);
  return browser.request(
    'POST',
    `${BASE}/workflow/steps/${step.stepId}/decisions`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      'if-match': `"${String(step.rowVersion)}"`,
    },
    undefined,
    { outcome, ...(comment === undefined ? {} : { comment }) },
  );
}

const openStepFor = async (person: Person, id: string) => {
  const { openStep } = await read(person, id);
  if (openStep === null) throw new Error('No open step for this person.');
  return openStep;
};

describe('a submitted subcontract variation', () => {
  it('is_numbered_shows_the_contract_reference_and_waits_for_another_person', async () => {
    const sent = await submitted();

    expect(sent).toMatchObject({
      status: 'under_assessment',
      contractReference: `CTR-${subcontractId}`,
    });
    expect(sent.ref).toMatch(/^SVAR-.*\d+$/);
    expect(sent.openStep).toBeNull();
    expect((await read(assessor, sent.id)).openStep).not.toBeNull();
    // A number is unique within its subcontract only, so a notice names the subcontract too.
    const work = await call(assessor, 'GET', '/api/v1/me/work-items');
    expect(work.body).toContain(`${sent.ref ?? ''} · CTR-${subcontractId}`);
    const listed = await call(who.surveyor, 'GET', url());
    expect(listed.body).toContain(sent.ref);
    expect(listed.body).toContain(`CTR-${subcontractId}`);
  });

  it('is_approved_by_that_person', async () => {
    const sent = await submitted();

    const answer = await decideStep(assessor, await openStepFor(assessor, sent.id), 'approved');

    expect(answer.statusCode, answer.body).toBe(200);
    expect((await read(who.surveyor, sent.id)).status).toBe('approved');
    const late = await act(sent.id, 'withdraw', (await read(who.surveyor, sent.id)).rowVersion);
    expect(late.statusCode, late.body).toBe(422);
  });

  it('keeps_its_number_when_sent_again_after_a_return', async () => {
    const sent = await submitted();
    const answer = await decideStep(
      assessor,
      await openStepFor(assessor, sent.id),
      'revise_and_resubmit',
      'Measure again.',
    );
    expect(answer.statusCode, answer.body).toBe(200);
    const returned = await read(who.surveyor, sent.id);
    expect(returned.status).toBe('returned');

    const again = await act(sent.id, 'submit', returned.rowVersion);

    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toMatchObject({ status: 'under_assessment', ref: sent.ref });
  });

  it('can_be_recalled_to_a_draft_and_sent_again', async () => {
    const sent = await submitted();

    const recalled = await act(sent.id, 'recall', sent.rowVersion);

    expect(recalled.statusCode, recalled.body).toBe(200);
    expect(recalled.json()).toMatchObject({ status: 'draft', ref: sent.ref });
    expect((await read(assessor, sent.id)).openStep).toBeNull();
    const again = await act(
      sent.id,
      'submit',
      recalled.json<SubcontractVariationDetail>().rowVersion,
    );
    expect(again.statusCode, again.body).toBe(200);
  });

  it('ends_its_chain_when_withdrawn', async () => {
    const sent = await submitted();
    const step = await openStepFor(assessor, sent.id);

    const withdrawn = await act(sent.id, 'withdraw', sent.rowVersion);

    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    const work = await call(assessor, 'GET', '/api/v1/me/work-items');
    expect(work.body).not.toContain(sent.id);
    const late = await decideStep(assessor, step, 'approved');
    expect([404, 409, 422], late.body).toContain(late.statusCode);
    expect((await read(who.surveyor, sent.id)).status).toBe('withdrawn');
  });

  it('says_so_and_can_be_recalled_when_nobody_may_assess_it', async () => {
    const made = await draft();

    // The only person who could assess it sends it.
    const response = await call(assessor, 'POST', `${url(made.id)}/submit`, {
      version: made.rowVersion,
    });

    expect(response.statusCode, response.body).toBe(200);
    const sent = response.json<SubcontractVariationDetail>();
    expect(sent).toMatchObject({
      status: 'under_assessment',
      assessorMissing: true,
      openStep: null,
    });
    const recalled = await call(assessor, 'POST', `${url(made.id)}/recall`, {
      version: sent.rowVersion,
    });
    expect(recalled.statusCode, recalled.body).toBe(200);
    expect(recalled.json()).toMatchObject({ status: 'draft', assessorMissing: false });
  });

  it('is_not_offered_to_the_person_who_recorded_it', async () => {
    const made = await call(assessor, 'POST', url(), {
      body: {
        titleEn: SENTINEL,
        lang: 'en',
        origin: 'contractor_instruction',
        cause: 'scope_change',
      },
    });
    expect(made.statusCode, made.body).toBe(201);
    const { id, rowVersion } = made.json<SubcontractVariation>();

    const sent = await act(id, 'submit', rowVersion);

    expect(sent.statusCode, sent.body).toBe(200);
    expect(await read(assessor, id)).toMatchObject({ openStep: null, assessorMissing: true });
  });

  it('is_not_offered_to_a_person_who_changed_it', async () => {
    const made = await draft();
    const edited = await call(assessor, 'PATCH', url(made.id), {
      body: { description: 'Measured on site.' },
      version: made.rowVersion,
    });
    expect(edited.statusCode, edited.body).toBe(200);

    const sent = await act(made.id, 'submit', edited.json<SubcontractVariation>().rowVersion);

    expect(sent.statusCode, sent.body).toBe(200);
    expect(await read(assessor, made.id)).toMatchObject({ openStep: null, assessorMissing: true });
  });

  it('has_nothing_to_recall_as_a_draft', async () => {
    const made = await draft();

    const response = await act(made.id, 'recall', made.rowVersion);

    expect(response.statusCode, response.body).toBe(422);
  });

  it('cannot_be_changed_while_it_is_assessed', async () => {
    const sent = await submitted();

    const response = await call(who.surveyor, 'PATCH', url(sent.id), {
      body: { description: 'More.' },
      version: sent.rowVersion,
    });

    expect(response.statusCode, response.body).toBe(422);
    const again = await act(sent.id, 'submit', sent.rowVersion);
    expect(again.statusCode, again.body).toBe(422);
    expect(again.json()).toMatchObject({ code: 'VARIATION_NOT_EDITABLE' });
  });

  it('waits_for_a_delay_event_when_it_claims_time', async () => {
    const made = await draft({ timeEffectDaysClaimed: 3 });

    const response = await act(made.id, 'submit', made.rowVersion);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'SUBCONTRACT_DELAY_EVENT_REQUIRED' });
    expect((await read(who.surveyor, made.id)).ref).toBeNull();
  });

  it('is_nothing_to_every_other_party', async () => {
    const sent = await submitted();
    const step = await openStepFor(assessor, sent.id);

    for (const name of OUTSIDERS) {
      const person = who[name];
      const answers = [
        await call(person, 'GET', url(sent.id)),
        await call(person, 'POST', `${url(sent.id)}/submit`, { version: sent.rowVersion }),
        await call(person, 'POST', `${url(sent.id)}/recall`, { version: sent.rowVersion }),
        await decideStep(person, step, 'approved'),
      ];
      for (const answer of answers) {
        expect([403, 404], `${nameOf(person)} ${answer.body}`).toContain(answer.statusCode);
        expect(answer.body, nameOf(person)).not.toContain(SENTINEL);
        expect(answer.body, nameOf(person)).not.toContain(sent.ref ?? 'SVAR');
      }
      for (const inbox of ['/api/v1/me/work-items', '/api/v1/me/notifications']) {
        const shown = await call(person, 'GET', inbox);
        expect(shown.body, `${nameOf(person)} ${inbox}`).not.toContain(sent.id);
      }
    }
    expect((await read(who.surveyor, sent.id)).status).toBe('under_assessment');
  });
});

describe('with a second person who may assess', () => {
  let second: Person;

  beforeAll(async () => {
    second = await seatsOn(run, TENANT).colleague(PROJECT, who.surveyor, 'commercial_manager');
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
        where project_member_id = (select id from project_members where user_id = $1)`,
      [second.userId],
    );
  });

  it('offers_the_step_to_the_one_who_did_not_write_it_and_refuses_the_writer', async () => {
    const made = await draft();
    const edited = await call(assessor, 'PATCH', url(made.id), {
      body: { description: 'Measured on site.' },
      version: made.rowVersion,
    });
    await act(made.id, 'submit', edited.json<SubcontractVariation>().rowVersion);

    expect((await read(assessor, made.id)).openStep).toBeNull();
    const step = await openStepFor(second, made.id);
    const refused = await decideStep(assessor, step, 'approved');
    expect([403, 404, 422], refused.body).toContain(refused.statusCode);
    expect((await read(who.surveyor, made.id)).status).toBe('under_assessment');
    const answer = await decideStep(second, step, 'approved');
    expect(answer.statusCode, answer.body).toBe(200);
  });

  it('does_not_offer_a_resent_record_to_its_first_sender', async () => {
    const made = await draft();
    const first = await call(assessor, 'POST', `${url(made.id)}/submit`, {
      version: made.rowVersion,
    });
    expect(first.statusCode, first.body).toBe(200);
    const returned = await decideStep(
      second,
      await openStepFor(second, made.id),
      'revise_and_resubmit',
      'Measure again.',
    );
    expect(returned.statusCode, returned.body).toBe(200);

    const again = await act(made.id, 'submit', (await read(who.surveyor, made.id)).rowVersion);

    expect(again.statusCode, again.body).toBe(200);
    expect((await read(assessor, made.id)).openStep).toBeNull();
    expect((await read(second, made.id)).openStep).not.toBeNull();
  });
});
