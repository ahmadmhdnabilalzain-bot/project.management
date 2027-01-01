/**
 * A project's code basis, with real sessions: every member of the project reads it, and only the
 * host's tenant administrator records it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { type Person, seatsOn } from '../support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_TENANT = randomUUID();
const FOREIGN_PROJECT = randomUUID();
const urlOf = (project: string) => `/api/v1/projects/${project}/project-code-basis`;

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
const people = new Map<string, Person>();

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** name, party type, project role, company roles */
const PARTIES = [
  ['administrator', 'developer', 'developer_representative', ['tenant_admin']],
  ['contractor', 'main_contractor', 'project_manager', ['organisation_admin']],
  ['consultant', 'supervision_consultant', 'resident_engineer', ['organisation_admin']],
] as const;
const MEMBERS = PARTIES.map(([name]) => name);
const OUTSIDE_THE_HOST = MEMBERS.slice(1);

async function party(
  partyType: string,
  projectRole: string,
  companyRoles: readonly string[],
  host: Person | undefined,
): Promise<Person> {
  const seats = seatsOn(run, TENANT);
  // A colleague of the host's administrator belongs to the host company.
  const person =
    host === undefined
      ? await seats.seat(PROJECT)
      : await seats.colleague(PROJECT, host, projectRole);
  // The database grants `tenant_admin` in the host company only.
  if (companyRoles.includes('tenant_admin')) {
    await run(`update organisations set tenant_owned = true where id = $1`, [
      person.organisationId,
    ]);
  }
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
    [person.userId, projectRole],
  );
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, role from memberships, unnest($2::text[]) role where user_id = $1`,
    [person.userId, companyRoles],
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

const ENTRY = {
  codeId: 'FX-FIRE',
  emirate: 'dubai',
  authority: 'Fixture Civil Defence',
  editionInForce: '2018',
  editionBasisDate: '2025-03-01',
  sourceNote: 'Building permit of the tower.',
};

const get = async (name: string, url = urlOf(PROJECT)) => (await as(name)).request('GET', url);

const put = async (
  name: string,
  rowVersion: number | undefined,
  body: object,
  url = urlOf(PROJECT),
) =>
  (await as(name)).request(
    'PUT',
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      ...(rowVersion === undefined ? {} : { 'if-match': `"${rowVersion}"` }),
    },
    undefined,
    body,
  );

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host'), ($2, 'Other')`, [
    TENANT,
    OTHER_TENANT,
  ]);
  await run(
    `insert into projects (id, tenant_id, name, code)
     values ($1, $2, 'Tower', 'TWR'), ($3, $4, 'Elsewhere', 'ELS')`,
    [PROJECT, TENANT, FOREIGN_PROJECT, OTHER_TENANT],
  );
  for (const [name, partyType, projectRole, companyRoles] of PARTIES) {
    people.set(name, await party(partyType, projectRole, companyRoles, undefined));
  }
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a project’s code basis, through a real session', () => {
  it.each(MEMBERS)('is empty at first, and the %s reads it', async (name) => {
    const response = await get(name);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({ projectId: PROJECT, entries: [], rowVersion: 1 });
    expect(response.headers.etag).toBe('"1"');
  });

  it.each(OUTSIDE_THE_HOST)('is not recorded by the %s', async (name) => {
    const response = await put(name, 1, { entries: [ENTRY] });

    expect(response.statusCode, response.body).toBe(404);
    expect((await get(name)).json()).toMatchObject({ entries: [] });
  });

  it('is recorded by the host’s administrator, and audited', async () => {
    const response = await put('administrator', 1, { entries: [ENTRY] });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({ projectId: PROJECT, entries: [ENTRY], rowVersion: 2 });
    expect((await get('consultant')).json()).toMatchObject({ entries: [ENTRY] });
    const { rows } = await run(
      `select actor_id from audit_event where record_type = 'project_code_basis'`,
    );
    expect(rows).toEqual([{ actor_id: who('administrator').userId }]);
  });

  it('needs the version that is current', async () => {
    const without = await put('administrator', undefined, { entries: [] });
    const stale = await put('administrator', 1, { entries: [] });

    expect(without.statusCode).toBe(428);
    expect(stale.statusCode).toBe(409);
    expect((await get('administrator')).json()).toMatchObject({ entries: [ENTRY] });
  });

  it.each([
    ['the same code twice', { entries: [ENTRY, ENTRY] }],
    ['a code id with spaces', { entries: [{ ...ENTRY, codeId: 'FX FIRE' }] }],
  ])('refuses %s', async (_name, body) => {
    const response = await put('administrator', 2, body);

    expect(response.statusCode, response.body).toBe(400);
  });

  it('refuses an amount of money in the note', async () => {
    const response = await put('administrator', 2, {
      entries: [{ ...ENTRY, sourceNote: 'AED 5,000' }],
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
  });

  it('does not reach another tenant’s project', async () => {
    const read = await get('administrator', urlOf(FOREIGN_PROJECT));
    const write = await put('administrator', 1, { entries: [] }, urlOf(FOREIGN_PROJECT));

    expect([403, 404], read.body).toContain(read.statusCode);
    expect([403, 404], write.body).toContain(write.statusCode);
  });
});
