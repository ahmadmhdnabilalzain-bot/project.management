/** What the certificate's session tests share: the engineers, the main contract and signing. */
import { randomUUID } from 'node:crypto';
import type { SignatureChallengeResponse, TocDetail } from '@pm/contracts';
import { expect } from 'vitest';
import { backdate } from './backdate.js';
import {
  app,
  BASE,
  browserOf,
  call,
  fixture,
  ok,
  PROJECT,
  run,
  TENANT,
  who,
} from './handover-session.js';
import { type Person, seatsOn } from './seats.js';

export const TOCS = `${BASE}/tocs`;
export const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(
  new Date(),
);

/** A second person of the consultant, unlimited, in the role that may certify. */
export async function engineer(): Promise<Person> {
  const person = await seatsOn(run, TENANT).colleague(PROJECT, who.lead, 'resident_engineer');
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId],
  );
  return person;
}

/** An engineer of another consultant company, appointed to nothing on the certificate. */
export async function otherConsultant(): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array['design_subconsultant'] where id = $1`, [
    person.organisationId,
  ]);
  await run(`update participants set party_type = 'design_subconsultant' where id = $1`, [
    person.participantId,
  ]);
  await run(
    `update project_member_roles set role_key = 'resident_engineer',
       abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId],
  );
  return person;
}

/** A supervision consultant company: its resident engineer and its lead design manager. */
export async function supervisionConsultant(): Promise<{ engineer: Person; manager: Person }> {
  const people = seatsOn(run, TENANT);
  const first = await people.seat(PROJECT, {
    partyType: 'supervision_consultant',
    role: 'resident_engineer',
  });
  const manager = await people.colleague(PROJECT, first, 'lead_consultant_design_manager');
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id in (select id from project_members where user_id = any($1))`,
    [[first.userId, manager.userId]],
  );
  return { engineer: first, manager };
}

/** A main contractor of the project that the primary main contract does not name. */
export async function otherMainContractor(): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array['main_contractor'] where id = $1`, [
    person.organisationId,
  ]);
  await run(`update participants set party_type = 'main_contractor' where id = $1`, [
    person.participantId,
  ]);
  await run(
    `update project_member_roles set role_key = 'project_manager',
       abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId],
  );
  return person;
}

/** The primary main contract: the developer employs the contractor, the consultant is Engineer. */
export async function mainContract(form: 'fidic_red' | 'fidic_silver_epc'): Promise<void> {
  const id = randomUUID();
  const write = (text: string, values: unknown[]) => backdate(fixture.adminPool, text, values);
  await write(
    `insert into contract (id, tenant_id, project_id, kind, reference, contract_form, is_primary,
       created_by_participant_id)
     values ($1, $2, $3, 'main', 'CTR-1', $4, true, $5)`,
    [id, TENANT, PROJECT, form, who.director.participantId],
  );
  for (const [participantId, role] of [
    [who.director.participantId, 'employer'],
    [who.contractor.participantId, 'contractor'],
    [who.lead.participantId, 'engineer'],
  ]) {
    await write(
      `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
       values ($1, $2, $3, $4, $5)`,
      [TENANT, PROJECT, id, participantId, role],
    );
  }
}

/** Names another company as the contractor of the main contract. */
export async function nameContractor(person: Person | null): Promise<void> {
  const write = (text: string, values: unknown[]) => backdate(fixture.adminPool, text, values);
  await write(`delete from contract_party where role = 'contractor'`, []);
  if (person === null) return;
  await write(
    `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
     select tenant_id, project_id, id, $1, 'contractor' from contract where is_primary`,
    [person.participantId],
  );
}

export const get = (person: Person, id: string) =>
  ok<TocDetail>(200, person, 'GET', `${TOCS}/${id}`);

/** Signs in again, as a signature asks, and returns the signature of the decision. */
export async function sign(person: Person, record: TocDetail, outcome: string, comment?: string) {
  const browser = await browserOf(person);
  const start = await browser.request('GET', '/api/auth/step-up?acr=pm-mfa&return_to=/sign');
  expect(start.statusCode, start.body).toBe(302);
  const target = new URL(String(start.headers.location));
  const code = app.idp.issueCode({
    sub: person.subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-mfa',
  });
  const state = target.searchParams.get('state') ?? '';
  const back = await browser.request('GET', `/api/auth/callback?code=${code}&state=${state}`);
  expect(back.statusCode, back.body).toBe(302);
  const challenge = await ok<SignatureChallengeResponse>(
    201,
    person,
    'POST',
    `${BASE}/signatures/challenges`,
    {
      body: {
        recordType: 'toc',
        recordId: record.id,
        stepId: record.step?.stepId,
        intentCode: outcome === 'approved' ? 'approve_record' : 'return_record',
        outcome,
        ...(comment === undefined ? {} : { comment }),
      },
      version: record.rowVersion,
    },
  );
  return {
    challengeId: challenge.challengeId,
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
  };
}

export async function decide(
  person: Person,
  id: string,
  options: { outcome?: string; signed?: boolean } = {},
) {
  const { outcome = 'approved', signed = false } = options;
  const record = await get(person, id);
  const { step } = record;
  const comment = outcome === 'approved' ? undefined : 'Finish the plant room first.';
  expect(step, 'no open step for this person').not.toBeNull();
  const stepId = step?.stepId ?? '';
  const signature = signed ? await sign(person, record, outcome, comment) : undefined;
  return call(person, 'POST', `${BASE}/workflow/steps/${stepId}/decisions`, {
    body: {
      outcome,
      ...(comment === undefined ? {} : { comment }),
      ...(signature === undefined ? {} : { signature }),
    },
    version: step?.rowVersion ?? 0,
  });
}

export const decided = async (...args: Parameters<typeof decide>) => {
  const response = await decide(...args);
  expect(response.statusCode, response.body).toBe(200);
};

export const dated = (person: Person, record: TocDetail, completionDate: string) =>
  call(person, 'PATCH', `${TOCS}/${record.id}`, {
    body: { completionDate },
    version: record.rowVersion,
  });
