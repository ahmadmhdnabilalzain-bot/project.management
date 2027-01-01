/**
 * Who was hurt and how (M08-3a, design 04-hse-incidents §3.4): only the company that holds the
 * record writes it, only a holder with the right reads it, every read is audited, and nothing of
 * it reaches the database, the audit log or an answer in the clear.
 */
import { incidentDetailSchema } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  adviser,
  colleague,
  company,
  developer,
  get,
  holder,
  newPlace,
  PROJECT,
  refused,
  run,
  send,
  TENANT,
  usePermitWorld,
} from './support/permit-world.js';
import type { Person } from './support/seats.js';

usePermitWorld();

let employer: Person;
let employerManager: Person;
let bystander: Person;
beforeAll(async () => {
  employer = await company('enabling_contractor', 'hse_officer');
  employerManager = await colleague(employer, 'hse_manager');
  bystander = await company('enabling_contractor', 'hse_officer');
});

const PERSON = { fullName: 'Synthetic Person Qzx', nationality: 'Nowhere' };
const MEDICAL = { injuryNature: 'Synthetic laceration Wvk', treatmentLevel: 'first_aid' };

/** A new incident with one injured person of `employerOrgId`, and the address of that case. */
async function injured(employerOrgId = employer.organisationId): Promise<string> {
  const response = await send(holder, 'POST', '/incidents', {
    reportedKind: 'injury',
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    locationNodeId: await newPlace(),
    summary: 'A worker was hurt on the slab.',
    summaryLanguage: 'en',
    workStopped: false,
    injured: [{ employerOrgId }],
  });
  expect(response.statusCode, response.body).toBe(201);
  const detail = incidentDetailSchema.parse(response.json());
  return `/incidents/${detail.id}/cases/${detail.cases[0]?.id ?? ''}`;
}

const put = (by: Person, url: string, body: object) => send(by, 'PUT', url, body);
const recorded = async (by: Person, url: string, body: object) => {
  const response = await put(by, url, body);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<object>();
};

describe('the injured person', () => {
  it('is recorded by the employer, answered with the case alone, and read back', async () => {
    const at = await injured();
    const answer = await recorded(employer, `${at}/person`, PERSON);
    expect(answer).toEqual({ caseId: at.split('/').at(-1) });
    const read = await get(employer, `${at}/person`);
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json()).toEqual(PERSON);
  });

  it('is hidden from every other company, whatever it sees of the incident', async () => {
    const at = await injured();
    await recorded(employer, `${at}/person`, PERSON);
    for (const [who, person] of Object.entries({ holder, adviser, developer, bystander })) {
      const response = await get(person, `${at}/person`);
      expect([403, 404], `${who}: ${response.body}`).toContain(response.statusCode);
      expect(response.body).not.toContain('Qzx');
    }
  });

  it('is recorded by nobody but the employer', async () => {
    const at = await injured();
    for (const person of [holder, bystander]) {
      await refused(put(person, `${at}/person`, PERSON), 404, 'NOT_FOUND');
    }
  });

  it('is recorded once', async () => {
    const at = await injured();
    await recorded(employer, `${at}/person`, PERSON);
    await refused(put(employer, `${at}/person`, PERSON), 409, 'INCIDENT_PRIVATE_ALREADY_RECORDED');
  });

  it('answers not found before anything was recorded, and for a case of another incident', async () => {
    const [at, other] = [await injured(), await injured()];
    await refused(get(employer, `${at}/person`), 404, 'NOT_FOUND');
    const crossed = `${at.split('/cases/')[0] ?? ''}/cases/${other.split('/').at(-1) ?? ''}`;
    await refused(put(employer, `${crossed}/person`, PERSON), 404, 'NOT_FOUND');
  });

  it('takes no new record once the incident is past classification', async () => {
    const at = await injured();
    await run(`update incidents set status = 'investigating' where id = $1`, [at.split('/')[2]]);
    await refused(put(employer, `${at}/person`, PERSON), 409, 'INCIDENT_TAKES_NO_RECORD');
  });

  it('is held by the main contractor for an employer without a login', async () => {
    const orgId = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, $3, array['domestic_subcontractor'])`,
      [orgId, TENANT, `Record only ${orgId}`],
    );
    await run(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'domestic_subcontractor', 'record_only', 'active')`,
      [TENANT, PROJECT, orgId],
    );
    const at = await injured(orgId);
    await refused(put(employer, `${at}/person`, PERSON), 404, 'NOT_FOUND');
    await recorded(holder, `${at}/person`, PERSON);
    expect((await get(holder, `${at}/person`)).json()).toEqual(PERSON);
  });
});

describe('the medical record', () => {
  it('is written and read by the employer’s HSE manager', async () => {
    const at = await injured();
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    const read = await get(employerManager, `${at}/medical`);
    expect(read.json()).toEqual(MEDICAL);
  });

  it('is closed to the officer who may see who was hurt', async () => {
    const at = await injured();
    await refused(put(employer, `${at}/medical`, MEDICAL), 403, 'FORBIDDEN');
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    await refused(get(employer, `${at}/medical`), 403, 'FORBIDDEN');
  });

  it('is closed to every other company', async () => {
    const at = await injured();
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    for (const [who, person] of Object.entries({ holder, adviser, developer, bystander })) {
      const response = await get(person, `${at}/medical`);
      expect([403, 404], `${who}: ${response.body}`).toContain(response.statusCode);
    }
  });
});

describe('what is stored', () => {
  it('holds no value in the clear, and audits each write and read by identifier', async () => {
    const at = await injured();
    const [, , incidentId, , caseId] = at.split('/');
    await recorded(employer, `${at}/person`, PERSON);
    await recorded(employerManager, `${at}/medical`, MEDICAL);
    await get(employer, `${at}/person`);
    await get(employerManager, `${at}/medical`);

    const { rows: stored } = await run(
      `select encode(full_name_enc || coalesce(nationality_enc, ''), 'escape') as sealed
         from incident_persons where case_id = $1
       union all
       select encode(injury_nature_enc || treatment_level_enc, 'escape')
         from incident_medical where case_id = $1`,
      [caseId],
    );
    expect(stored).toHaveLength(2);
    const { rows: audit } = await run(
      `select action, to_jsonb(a)::text as entry from audit_event a where record_id = $1 order by action`,
      [incidentId],
    );
    expect(audit.map((row: { action: string }) => row.action)).toEqual([
      'incident.medical_read',
      'incident.medical_recorded',
      'incident.person_read',
      'incident.person_recorded',
      'incident.reported',
    ]);
    const everything = JSON.stringify([stored, audit]);
    for (const value of ['Qzx', 'Wvk', 'Nowhere', 'first_aid']) {
      expect(everything).not.toContain(value);
    }
  });
});
