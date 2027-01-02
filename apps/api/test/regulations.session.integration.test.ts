import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** The reference read by a signed-in browser, with the principal the session builds. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let member: Person;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}/regulations`;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name, code)
     values ($1, $3, 'Tower', 'TWR'), ($2, $3, 'Villas', 'VIL')`,
    [PROJECT, OTHER_PROJECT, TENANT],
  );
  member = await seatsOn(run, TENANT).seat(PROJECT);
  app = await startAuthApp(
    { MODULES_ENABLED: 'regulations' },
    undefined,
    fixture.createAppDatabase(4),
  );
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const get = async (url: string, signedIn = true) => {
  const browser = new Browser(app);
  if (signedIn) await browser.signIn(member.subject);
  return browser.request('GET', url);
};

describe('the reference over HTTP', () => {
  it('gives_a_member_an_entry_with_mark_source_and_date', async () => {
    const response = await get(`${BASE}/FED-FIRE-002`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      id: 'FED-FIRE-002',
      mark: 'V',
      notices: [],
      readOn: '2026-12-22',
      otherEmirate: false,
    });
  });

  it('marks_an_unconfirmed_entry', async () => {
    const response = await get(`${BASE}/FED-TEL-002`);
    expect(response.json()).toMatchObject({
      mark: 'U',
      notices: expect.arrayContaining([
        { en: 'not confirmed at the source', ar: 'لم يتم التأكد منه من المصدر' },
      ]) as unknown,
    });
  });

  it('searches_the_federal_rules_and_an_emirate_that_is_asked_for', async () => {
    const federal = await get(`${BASE}?q=decennial%20liability`);
    expect(federal.statusCode, federal.body).toBe(200);
    expect(federal.json()).toMatchObject({
      outcome: 'found',
      projectEmirate: null,
      emirates: [],
      page: { nextCursor: null },
    });
    const dubai = await get(`${BASE}?q=boundary%20wall%20height&emirate=dubai`);
    expect(dubai.json<{ data: { id: string }[] }>().data.map((e) => e.id)).toContain('DXB-DBC-018');
  });

  it('answers_not_in_the_reference', async () => {
    const response = await get(`${BASE}?q=zorbing%20unicorns`);
    expect(response.json()).toMatchObject({ outcome: 'not_in_reference', data: [] });
  });

  it('refuses_a_bad_query_and_an_unknown_entry', async () => {
    for (const url of [BASE, `${BASE}?q=wall&limit=21`, `${BASE}?q=wall&offset=1`]) {
      expect((await get(url)).statusCode, url).toBe(400);
    }
    expect((await get(`${BASE}/DXB-DBC-999`)).statusCode).toBe(404);
  });

  // The parties that sign in (L-061): subcontractors and suppliers have no login.
  it.each([
    ['developer', 'developer_representative'],
    ['lead_consultant', 'resident_engineer'],
    ['main_contractor', 'project_manager'],
  ])('reads_the_reference_as_%s', async (partyType, role) => {
    const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
    const person = await seatsOn(run, TENANT).seat(PROJECT);
    await run(`update participants set party_type = $2 where id = $1`, [
      person.participantId,
      partyType,
    ]);
    // The consultant is limited to one trade, as an engineer on site usually is.
    const limits =
      role === 'resident_engineer'
        ? '{"disciplines":["STR"],"locations":"all"}'
        : '{"disciplines":"all","locations":"all"}';
    await run(
      `update project_member_roles set abac_conditions = $2
        where project_member_id in (select id from project_members where participant_id = $1)`,
      [person.participantId, limits],
    );
    await run(
      `update project_member_roles set role_key = $2
        where project_member_id in (select id from project_members where participant_id = $1)`,
      [person.participantId, role],
    );
    const browser = new Browser(app);
    await browser.signIn(person.subject);

    const entry = await browser.request('GET', `${BASE}/DXB-DBC-018`);
    const found = await browser.request('GET', `${BASE}?q=decennial%20liability`);

    expect(entry.statusCode, entry.body).toBe(200);
    expect(entry.json()).toMatchObject({ otherEmirate: false });
    expect(entry.body).toContain("The project's emirate is not recorded");
    expect(found.json()).toMatchObject({ outcome: 'found' });
  });

  it('is_off_in_an_installation_that_has_not_switched_it_on', async () => {
    const off = await startAuthApp({}, undefined, fixture.createAppDatabase(2));
    const browser = new Browser(off);
    await browser.signIn(member.subject);
    const response = await browser.request('GET', `${BASE}/FED-FIRE-002`);
    expect(response.statusCode, response.body).toBe(404);
    expect(response.json()).toMatchObject({ code: 'MODULE_DISABLED' });
  });

  it('is_closed_to_the_signed_out_and_to_a_project_the_person_is_not_on', async () => {
    expect((await get(`${BASE}?q=wall`, false)).statusCode).toBe(401);
    const other = await get(`/api/v1/projects/${OTHER_PROJECT}/regulations?q=wall`);
    expect([403, 404], other.body).toContain(other.statusCode);
  });
});
