/**
 * The owner's brief with real sessions (M17-4a): who may read it, and that each section holds what
 * its own module shows the reader.
 */
import { inspectionDetailSchema, type InspectionDetail, ownerBriefSchema } from '@pm/contracts';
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

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let engineer: Person;
let inspector: Person;
let developer: Person;
let rival: Person;
let pmc: Person;
let finance: Person;
let costConsultant: Person;
let activity: string;
let place: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function as(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

async function company(partyType: string, role: string, orgType = partyType): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    orgType,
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

async function node(table: 'wbs_nodes' | 'location_nodes', type: string, code: string) {
  const { rows } = await run(
    `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, $3, $4, $4, '/' || $4, 0, $5, $5) returning id`,
    [TENANT, PROJECT, type, code, engineer.userId],
  );
  return (rows[0] as { id: string }).id;
}

async function send(
  person: Person,
  method: 'POST' | 'PATCH' | 'PUT',
  url: string,
  body: object,
  version?: number,
  key: string = randomUUID(),
) {
  const browser = await as(person);
  return browser.request(method, `${BASE}${url}`, headersOf(version, key), undefined, body);
}

const headersOf = (version: number | undefined, key: string) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${key}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

const read = async (person: Person, id: string): Promise<InspectionDetail> => {
  const response = await (await as(person)).request('GET', `${BASE}/inspection-requests/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return inspectionDetailSchema.strict().parse(response.json());
};

const act = async (
  person: Person,
  id: string,
  path: string,
  body: object = {},
  method: 'POST' | 'PUT' = 'POST',
) =>
  send(
    person,
    method,
    `/inspection-requests/${id}${path}`,
    body,
    (await read(person, id)).rowVersion,
  );

async function ok(response: Promise<{ statusCode: number; body: string }>, status = 200) {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  engineer = await company('main_contractor', 'project_manager');
  inspector = await company('lead_consultant', 'resident_engineer');
  developer = await company('developer', 'developer_representative');
  rival = await company('enabling_contractor', 'project_manager');
  pmc = await company('pmc', 'developer_representative');
  finance = await company('developer', 'developer_finance');
  costConsultant = await company('cost_consultant', 'developer_representative');
  app = await startAuthApp({}, undefined, database);
  activity = await node('wbs_nodes', 'project', 'P');
  place = await node('location_nodes', 'building', 'B1');
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const DAY = 86_400_000;

const slotIn = (days: number) => {
  const startsAt = new Date(Date.now() + days * DAY);
  return {
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(),
  };
};

async function scheduledIn(days: number): Promise<string> {
  const created = await send(engineer, 'POST', '/inspection-requests', {
    disciplineCode: 'CIVIL',
    wbsNodeId: activity,
    locationNodeId: place,
    noItpReason: 'No plan point covers this pour.',
    lang: 'en',
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id } = created.json<InspectionDetail>();
  const items = ['approved_drawings', 'approved_materials', 'area_ready'].map((itemKey) => ({
    itemKey,
    answer: 'yes',
  }));
  await ok(act(engineer, id, '/checklist', { items }, 'PUT'));
  await ok(act(engineer, id, '/submit', slotIn(days)));
  await ok(act(inspector, id, '/slots', { action: 'accept' }));
  return id;
}

async function raise(impactLevel: string, titleEn: string): Promise<void> {
  const response = await send(engineer, 'POST', '/blockers', {
    clientId: randomUUID(),
    blockedOrgId: engineer.organisationId,
    blockingOrgId: inspector.organisationId,
    reasonCategory: 'preceding_work',
    titleEn,
    locationId: place,
    neededBy: '2099-01-01',
    impactLevel,
    source: { kind: 'manual' },
  });
  expect(response.statusCode, response.body).toBe(201);
}

const brief = async (person: Person, query = '') =>
  (await as(person)).request('GET', `${BASE}/owner-brief${query}`);

async function read_(person: Person, query = '') {
  const response = await brief(person, query);
  expect(response.statusCode, response.body).toBe(200);
  return ownerBriefSchema.strict().parse(response.json());
}

const section = async (person: Person, id: string, query = '') =>
  (await read_(person, query)).sections.find((one) => one.id === id);

describe('the owner’s brief', () => {
  it('says that nothing is recorded, section by section, on a project with no records', async () => {
    const got = await read_(developer);

    expect(got.sections.map((one) => [one.id, one.status])).toEqual([
      ['progress', 'empty'],
      ['delays_by_cause', 'empty'],
      ['current_issues', 'empty'],
      ['upcoming_inspections', 'empty'],
    ]);
    expect(got.scope).toBe('visible_to_you');
    expect(got.periodFrom < got.periodTo.slice(0, 10)).toBe(true);
  });

  it('is written for the developer and the PMC, and for nobody else', async () => {
    for (const [who, person] of Object.entries({ developer, pmc })) {
      const response = await brief(person);
      expect(response.statusCode, `${who}: ${response.body}`).toBe(200);
    }
    for (const person of [engineer, inspector, rival, costConsultant]) {
      const response = await brief(person);
      expect(response.statusCode, response.body).toBe(403);
    }
    const nobody = await new Browser(app).request('GET', `${BASE}/owner-brief`);
    expect(nobody.statusCode, nobody.body).toBe(401);
  });

  it('is refused to an owner-side role that lacks a section, never served thinner', async () => {
    const response = await brief(finance);

    expect(response.statusCode, response.body).toBe(404);
  });

  it.each(['?topN=2', '?topN=11', '?lookAheadDays=10', '?format=pdf'])(
    'refuses %s',
    async (query) => {
      const response = await brief(developer, query);

      expect(response.statusCode, response.body).toBe(400);
    },
  );

  it('counts open blockers by cause and names the worst first, with no total row', async () => {
    await raise('low', 'Paint not delivered');
    await raise('stopped', 'Ceiling not ready');
    await raise('high', 'Lift shaft blocked');
    await raise('medium', 'Power off on level two');

    expect(await section(developer, 'delays_by_cause')).toMatchObject({
      status: 'ok',
      body: { causes: [{ causeClass: 'consultant', open: 4, late: 0 }] },
    });
    const issues = await section(developer, 'current_issues', '?topN=3');
    expect(issues?.id === 'current_issues' && issues.body).toMatchObject({
      totalOpen: 4,
      items: [
        { titleEn: 'Ceiling not ready', impactLevel: 'stopped', daysLate: 0 },
        { titleEn: 'Lift shaft blocked' },
        { titleEn: 'Power off on level two' },
      ],
    });
  });

  it('counts a blocker past its date as late', async () => {
    await run(`update blockers set needed_by = current_date - 3 where title_en = $1`, [
      'Lift shaft blocked',
    ]);

    expect(await section(developer, 'delays_by_cause')).toMatchObject({
      body: { causes: [{ open: 4, late: 1 }] },
    });
  });

  it('lists the inspections agreed within the look-ahead, soonest first', async () => {
    const later = await scheduledIn(20);
    const sooner = await scheduledIn(3);
    const soonest = await scheduledIn(2);

    expect(await section(developer, 'upcoming_inspections')).toMatchObject({
      status: 'ok',
      body: { total: 2, items: [{ id: soonest }, { id: sooner }] },
    });
    expect(await section(developer, 'upcoming_inspections', '?lookAheadDays=30')).toMatchObject({
      body: { total: 3, items: [{ id: soonest }, { id: sooner }, { id: later }] },
    });
    expect(await section(developer, 'upcoming_inspections', '?lookAheadDays=7')).toMatchObject({
      body: { total: 2 },
    });
  });

  it('leaves out what is over: a cancelled blocker, a cancelled inspection, a time gone by', async () => {
    const mine = await (await as(engineer)).request('GET', `${BASE}/blockers`);
    const first = mine
      .json<{ items: { id: string; rowVersion: number; titleEn: string }[] }>()
      .items.find((one) => one.titleEn === 'Ceiling not ready');
    await ok(
      send(
        engineer,
        'POST',
        `/blockers/${first?.id}/cancel`,
        { reason: 'Error' },
        first?.rowVersion,
      ),
    );
    const cancelled = await scheduledIn(4);
    await ok(act(engineer, cancelled, '/cancel', { reason: 'Pour postponed.' }));
    const gone = await scheduledIn(5);
    await run(
      `update inspection_slots set starts_at = now() - interval '2 hours',
         ends_at = now() - interval '1 hour'
       where attempt_id in (select id from inspection_attempts where request_id = $1)`,
      [gone],
    );

    expect(await section(developer, 'delays_by_cause')).toMatchObject({
      body: { causes: [{ open: 3 }] },
    });
    expect(await section(developer, 'current_issues')).toMatchObject({ body: { totalOpen: 3 } });
    expect(await section(developer, 'upcoming_inspections')).toMatchObject({ body: { total: 2 } });
  });
});
