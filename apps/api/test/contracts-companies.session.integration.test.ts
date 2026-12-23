/**
 * What the contract screens read beside the headers: the companies on each contract by name, and
 * the companies a writer may put on one. As a signed-in browser, with the principal the session
 * builds, against the real tables and row-level security.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let employer: Person;
let contractor: Person;
let onlyReads: Person;
let elsewhere: Person;
let contractId: string;

const TENANT = randomUUID();
const OTHER_TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const SUPPLIER = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}/contracts`;
const CHOICES = `/api/v1/projects/${PROJECT}/contract-party-choices`;

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

const signedIn = async (person: Person): Promise<Browser> => {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
};

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host'), ($2, 'Other')`, [
    TENANT,
    OTHER_TENANT,
  ]);
  await run(
    `insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR'), ($3, $2, 'Mall', 'MAL')`,
    [PROJECT, TENANT, OTHER_PROJECT],
  );
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const people = seatsOn(run, TENANT);
  employer = await people.seat(PROJECT);
  contractor = await people.seat(PROJECT);
  onlyReads = await people.seat(PROJECT);
  elsewhere = await people.seat(OTHER_PROJECT);
  // A main contract is written by the developer, as its finance officer (leader, P-CON-2).
  await run(`update organisations set party_types = '{developer}' where id = $1`, [
    employer.organisationId,
  ]);
  await run(`update participants set party_type = 'developer' where id = $1`, [
    employer.participantId,
  ]);
  await run(
    `update project_member_roles set role_key = 'developer_finance'
      where project_member_id = (select id from project_members where participant_id = $1)`,
    [employer.participantId],
  );
  await run(
    `update project_member_roles set role_key = 'legal_officer'
      where project_member_id = (select id from project_members where participant_id = $1)`,
    [onlyReads.participantId],
  );
  const name = (id: string, en: string, ar: string | null) =>
    run(`update organisations set legal_name_en = $2, legal_name_ar = $3 where id = $1`, [
      id,
      en,
      ar,
    ]);
  await name(employer.organisationId, 'Ironbark', 'أيرنبارك');
  await name(contractor.organisationId, 'Glasswing', null);
  await name(onlyReads.organisationId, 'Keystone', null);
  await name(elsewhere.organisationId, 'Elsewhere', null);
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Tidewater', '{supplier}')`,
    [SUPPLIER, TENANT],
  );
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $1, 'supplier', 'record_only', 'active')`,
    [SUPPLIER, TENANT, PROJECT],
  );

  // None of these may be offered: not yet in, put out, a deleted seat and a deleted company.
  for (const [company, status, gone] of [
    ['Invited', 'invited', 'nothing'],
    ['Removed', 'removed', 'nothing'],
    ['Seat deleted', 'active', 'participant'],
    ['Company deleted', 'active', 'organisation'],
  ] as const) {
    const id = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types, deleted_at)
       values ($1, $2, $3, '{supplier}', case when $4 then now() end)`,
      [id, TENANT, company, gone === 'organisation'],
    );
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type,
         access_mode, status, deleted_at)
       values ($1, $2, $3, $1, 'supplier', 'record_only', $4, case when $5 then now() end)`,
      [id, TENANT, PROJECT, status, gone === 'participant'],
    );
  }

  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
  const browser = await signedIn(employer);
  const created = await browser.request(
    'POST',
    BASE,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
    undefined,
    {
      kind: 'main',
      reference: 'ORD-1',
      parties: [
        { participantId: employer.participantId, role: 'employer' },
        { participantId: contractor.participantId, role: 'contractor' },
      ],
    },
  );
  expect(created.statusCode, created.body).toBe(201);
  contractId = created.json<{ id: string }>().id;
}, 180_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const named = (person: Person, role: string, name: string, nameAr: string | null = null) => ({
  participantId: person.participantId,
  role,
  organisationId: person.organisationId,
  organisationName: name,
  organisationNameAr: nameAr,
});

describe('the companies of a contract', () => {
  it('are named on the register and on the contract, to a company that only reads', async () => {
    const browser = await signedIn(onlyReads);
    const expected = [
      named(contractor, 'contractor', 'Glasswing'),
      named(employer, 'employer', 'Ironbark', 'أيرنبارك'),
    ];

    const list = await browser.request('GET', BASE);
    const parties = await browser.request('GET', `${BASE}/${contractId}/parties`);

    expect(list.json<{ items: { parties: unknown }[] }>().items[0]?.parties).toEqual(expected);
    expect(parties.json<{ items: unknown }>().items).toEqual(expected);
  });
});

describe('the companies a writer may put on a contract', () => {
  it('are the active companies of this project and of no other', async () => {
    const browser = await signedIn(employer);

    const response = await browser.request('GET', CHOICES);

    expect(response.statusCode, response.body).toBe(200);
    const { items } = response.json<{ items: Record<string, unknown>[] }>();
    expect(items.map((item) => item['organisationName'])).toEqual([
      'Glasswing',
      'Ironbark',
      'Keystone',
      'Tidewater',
    ]);
    expect(items.at(-1)).toEqual({
      participantId: SUPPLIER,
      organisationId: SUPPLIER,
      organisationName: 'Tidewater',
      organisationNameAr: null,
      partyClass: 'supplier',
      accessMode: 'record_only',
    });
  });

  it('are not listed to a company that writes no contract', async () => {
    const browser = await signedIn(onlyReads);

    const response = await browser.request('GET', CHOICES);

    expect(response.statusCode, response.body).toBe(403);
    expect(response.body).not.toContain('Tidewater');
  });

  it('answers 404 to a person with no seat on the project', async () => {
    const browser = await signedIn(elsewhere);

    const response = await browser.request('GET', CHOICES);

    expect(response.statusCode, response.body).toBe(404);
  });
});
