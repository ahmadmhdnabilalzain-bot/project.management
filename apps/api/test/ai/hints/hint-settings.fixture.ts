/** A host with an administrator and a deputy, and outsiders, who sign in for real. */
import { randomUUID } from 'node:crypto';
import { HINTS_STATEMENT_VERSION } from '@pm/contracts';
import type { Database } from '../../../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../../support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from '../../support/migrated-postgres.js';
import { type Person, seatsOn } from '../../support/seats.js';

export const TENANT = randomUUID();
export const PROJECT = randomUUID();
const OTHER_TENANT = randomUUID();
export const FOREIGN_PROJECT = randomUUID();
export const TENANT_URL = '/api/v1/ai-settings/hints';
export const projectUrl = (project: string) => `/api/v1/projects/${project}/ai-settings/hints`;

let fixture: MigratedPostgres;
export let database: Database;
export let commercial: StartedAuthApp;
export let government: StartedAuthApp;
const people = new Map<string, Person>();

export const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** name, party type, project role, company roles */
const PARTIES = [
  ['administrator', 'developer', 'developer_representative', ['tenant_admin']],
  ['director', 'developer', 'project_director', []],
  ['deputy', 'developer', 'project_director', ['tenant_admin']],
  ['contractor', 'main_contractor', 'project_manager', ['organisation_admin']],
  ['consultant', 'supervision_consultant', 'resident_engineer', ['organisation_admin']],
] as const;
export const OUTSIDERS = PARTIES.map(([name]) => name).filter(
  (name) => name !== 'administrator' && name !== 'deputy',
);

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

export const who = (name: string): Person => {
  const person = people.get(name);
  if (!person) throw new Error(`Nobody is called ${name}.`);
  return person;
};

async function as(name: string, app = commercial): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(who(name).subject);
  return browser;
}

const headersFor = (rowVersion?: number) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  ...(rowVersion === undefined ? {} : { 'if-match': `"${rowVersion}"` }),
});

export const get = async (name: string, url: string, app = commercial) =>
  (await as(name, app)).request('GET', url);

export const put = async (
  name: string,
  url: string,
  rowVersion: number | undefined,
  body: object,
  app = commercial,
) => (await as(name, app)).request('PUT', url, headersFor(rowVersion), undefined, body);

export const ENABLE = { enabled: true, acceptStatementVersion: HINTS_STATEMENT_VERSION };
export const BUDGET = 50_000_000;

export async function startSettingsWorld(): Promise<void> {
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
    const isColleague = name === 'director' || name === 'deputy';
    const host = isColleague ? who('administrator') : undefined;
    people.set(name, await party(partyType, projectRole, companyRoles, host));
  }
  commercial = await startAuthApp({ AI_CLIENT_SECTOR: 'commercial' }, undefined, database);
  government = await startAuthApp({}, undefined, database);
}

export async function stopSettingsWorld(): Promise<void> {
  await closeAuthApps();
  await fixture.stop();
}
