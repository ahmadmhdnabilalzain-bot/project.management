/**
 * Who changes which seats, with real sessions for every party that signs in: each company its
 * own, the main contractor also for a company without a login, nobody another company's.
 */
import type { OrganisationWidget, WidgetData } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const ROLE_IDS = { project_director: randomUUID(), foreman: randomUUID() };
const PHONE = '+971 4 000 0000';

interface Chart {
  companies: {
    participantId: string;
    mayEdit: boolean;
    seats: {
      id: string;
      holders: { workPhone: string | null; contactVisibility: string | null }[];
    }[];
  }[];
}

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
const people = new Map<string, Person>();

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const PARTIES = [
  ['representative', 'developer', 'developer_representative'],
  ['director', 'developer', 'project_director'],
  ['resident', 'supervision_consultant', 'resident_engineer'],
  ['lead', 'lead_consultant', 'lead_consultant_design_manager'],
  ['contractor', 'main_contractor', 'project_manager'],
  ['enabling', 'enabling_contractor', 'project_manager'],
  ['subconsultant', 'design_subconsultant', 'lead_consultant_design_manager'],
  ['laboratory', 'testing_lab', 'verifier_lead'],
  ['agency', 'tpi_agency', 'verifier_lead'],
  ['commissioning', 'commissioning_agent', 'verifier_lead'],
  ['hotel', 'hotel_operator', 'verifier_lead'],
  ['broker', 'insurer_broker', 'legal_officer'],
  ['suspended', 'lead_consultant', 'resident_engineer'],
] as const;

async function company(partyType: string, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
  return person;
}

const who = (name: string): Person => {
  const person = people.get(name);
  if (!person) throw new Error(`Nobody is called ${name}.`);
  return person;
};

async function as(name: string): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(who(name).subject);
  return browser;
}

async function post(name: string, url: string, body: object) {
  const browser = await as(name);
  const headers = { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` };
  return browser.request('POST', `${BASE}${url}`, headers, undefined, body);
}

const addSeat = (name: string, of: string, role: keyof typeof ROLE_IDS = 'project_director') =>
  post(name, '/positions', {
    participantId: who(of).participantId,
    staffRoleId: ROLE_IDS[role],
  });

async function chartAs(name: string): Promise<Chart> {
  const response = await (await as(name)).request('GET', `${BASE}/org-chart`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Chart>();
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  for (const [code, id] of Object.entries(ROLE_IDS)) {
    await run(
      `insert into staff_role (id, tenant_id, code, name_en, name_ar, department_code, tier,
         party_types, sort_order, origin, catalogue_version)
       values ($1, $2, $3, $3, $3, 'management', $4,
         '{developer,lead_consultant,supervision_consultant,main_contractor,enabling_contractor,domestic_subcontractor,design_subconsultant,testing_lab,tpi_agency,commissioning_agent,hotel_operator}',
         1, 'system', 1)`,
      [id, TENANT, code, code === 'foreman' ? 'supervisor' : 'management'],
    );
  }
  for (const [name, partyType, role] of PARTIES) {
    people.set(name, await company(partyType, role));
  }
  // The client's company hosts this project. The mark is fixed at creation, and the seat helper
  // creates a guest, so the fixture sets it past the trigger.
  const host = who('representative').participantId;
  await run(`set session_replication_role = replica;
    update participants set is_host = true where id = '${host}';
    set session_replication_role = default`);
  await run(`update participants set status = 'suspended' where id = $1`, [
    who('suspended').participantId,
  ]);
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('who changes the seats, through a real session', () => {
  it.each([
    'representative',
    'director',
    'resident',
    'lead',
    'contractor',
    'subconsultant',
    'laboratory',
    'agency',
    'commissioning',
    'hotel',
  ])('lets the %s add a seat to their own company and no other', async (name) => {
    const own = await addSeat(name, name);
    expect(own.statusCode, own.body).toBe(201);
    const other = name === 'contractor' ? 'resident' : 'contractor';
    expect((await addSeat(name, other)).statusCode).toBe(403);
    const editable = (await chartAs(name)).companies.filter((one) => one.mayEdit);
    expect(editable.map((one) => one.participantId)).toEqual([who(name).participantId]);
  });

  it('gives an insurance broker neither the chart nor a seat', async () => {
    const chart = await (await as('broker')).request('GET', `${BASE}/org-chart`);
    expect([403, 404]).toContain(chart.statusCode);
    expect([403, 404]).toContain((await addSeat('broker', 'broker')).statusCode);
  });

  it('refuses a suspended company a write and still shows it the chart', async () => {
    expect((await addSeat('suspended', 'suspended')).statusCode).toBe(403);
    const seen = await chartAs('suspended');
    expect(seen.companies.every((one) => !one.mayEdit)).toBe(true);
  });

  it('keeps a narrowed contact from the host and every other company', async () => {
    const seat = (await addSeat('contractor', 'contractor')).json<{ id: string }>();
    const held = await post('contractor', `/positions/${seat.id}/holders`, {
      kind: 'contact',
      contactName: 'Rami Invented',
      contactWorkPhone: PHONE,
      contactVisibility: 'organisation',
    });
    expect(held.statusCode, held.body).toBe(201);
    const holderFor = async (name: string) =>
      (await chartAs(name)).companies.flatMap((one) => one.seats).find((one) => one.id === seat.id)
        ?.holders[0];
    for (const reader of ['representative', 'director', 'resident', 'enabling']) {
      expect(await holderFor(reader)).toMatchObject({ workPhone: null, contactVisibility: null });
    }
    expect(await holderFor('contractor')).toMatchObject({
      workPhone: PHONE,
      contactVisibility: 'organisation',
    });
  });

  it('seats a foreman only as a person who signs in', async () => {
    const seat = (await addSeat('contractor', 'contractor', 'foreman')).json<{ id: string }>();
    const holders = `/positions/${seat.id}/holders`;
    const named = await post('contractor', holders, { kind: 'contact', contactName: 'A Foreman' });
    expect(named.statusCode).toBe(422);
    const signedIn = await post('contractor', holders, {
      kind: 'user',
      userId: who('contractor').userId,
    });
    expect(signedIn.statusCode, signedIn.body).toBe(201);
  });

  it('lets only the main contractor record a company without a login', async () => {
    // A company with no login: an organisation and its place on the project, and no user.
    const organisation = randomUUID();
    const participant = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Ceilings', '{domestic_subcontractor}')`,
      [organisation, TENANT],
    );
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
         access_mode)
       values ($1, $2, $3, $4, 'domestic_subcontractor', 'active', 'record_only')`,
      [participant, TENANT, PROJECT, organisation],
    );
    const record = (name: string) =>
      post(name, '/positions', {
        participantId: participant,
        staffRoleId: ROLE_IDS.project_director,
      });
    expect((await record('representative')).statusCode).toBe(403);
    expect((await record('resident')).statusCode).toBe(403);
    const recorded = await record('contractor');
    expect(recorded.statusCode, recorded.body).toBe(201);
  });
});

describe('the project organisation widget (W40)', () => {
  const widget = async (name: string) =>
    (await as(name)).request('GET', `${BASE}/widgets/W40/data`);

  beforeAll(async () => {
    // One seat nobody holds beside one that is held: only the second counts.
    expect((await addSeat('contractor', 'contractor')).statusCode).toBe(201);
    const seat = (await addSeat('contractor', 'contractor')).json<{ id: string }>();
    const held = await post('contractor', `/positions/${seat.id}/holders`, {
      kind: 'contact',
      contactName: 'Salma Invented',
      contactWorkPhone: PHONE,
      contactVisibility: 'project',
    });
    expect(held.statusCode, held.body).toBe(201);
  });

  it.each(['representative', 'director', 'resident', 'lead', 'contractor', 'suspended'])(
    'shows the %s the companies of their chart, with names and no contact detail',
    async (name) => {
      const response = await widget(name);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.body).not.toContain(PHONE);
      const data = response.json<WidgetData>();
      expect(data).toMatchObject({ widgetId: 'W40', widgetVersion: 2, status: 'ready' });
      if (data.status !== 'ready') throw new Error('W40 is not ready');
      const shown = data.data as unknown as OrganisationWidget;
      const chart = await chartAs(name);
      expect(shown.companies).toBe(chart.companies.length);
      expect(shown.hasMore).toBe(true);
      expect(shown.items.map((row) => row.participantId)).toEqual(
        chart.companies.slice(0, 5).map((one) => one.participantId),
      );
      for (const row of shown.items) {
        const company = chart.companies.find((one) => one.participantId === row.participantId);
        const held = company?.seats.filter((seat) => seat.holders.length > 0) ?? [];
        expect(row.positionsHeld).toBe(held.length);
        expect(row.leadName === null).toBe(held.length === 0);
      }
      expect(shown.link).toBe(`/projects/${PROJECT}/organisation`);
    },
  );

  it('shows nothing of the chart to an insurance broker', async () => {
    const response = await widget('broker');
    expect([403, 404]).toContain(response.statusCode);
  });
});
