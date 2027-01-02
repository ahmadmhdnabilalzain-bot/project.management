/**
 * The switches of the AI hints, with real sessions: the host's tenant administrator and nobody
 * else; off and without a budget until set; a project only with its guest terms confirmed.
 */
import { randomUUID } from 'node:crypto';
import { HINTS_STATEMENT_VERSION } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../../src/platform/database/database.js';
import { MODULE_SWITCHES } from '../../../src/platform/modules/module-switches.token.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../../support/auth-session-harness.js';
import { switchesWithOff } from '../../support/module-switches.js';
import { type MigratedPostgres, startMigratedPostgres } from '../../support/migrated-postgres.js';
import { type Person, seatsOn } from '../../support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_TENANT = randomUUID();
const FOREIGN_PROJECT = randomUUID();
const TENANT_URL = '/api/v1/ai-settings/hints';
const projectUrl = (project: string) => `/api/v1/projects/${project}/ai-settings/hints`;

let fixture: MigratedPostgres;
let database: Database;
let commercial: StartedAuthApp;
let government: StartedAuthApp;
const people = new Map<string, Person>();

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** name, party type, project role, company roles */
const PARTIES = [
  ['administrator', 'developer', 'developer_representative', ['tenant_admin']],
  ['director', 'developer', 'project_director', []],
  ['contractor', 'main_contractor', 'project_manager', ['organisation_admin']],
  ['consultant', 'supervision_consultant', 'resident_engineer', ['organisation_admin']],
] as const;
const OUTSIDERS = PARTIES.slice(1).map(([name]) => name);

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

const get = async (name: string, url: string, app = commercial) =>
  (await as(name, app)).request('GET', url);

const put = async (
  name: string,
  url: string,
  rowVersion: number | undefined,
  body: object,
  app = commercial,
) => (await as(name, app)).request('PUT', url, headersFor(rowVersion), undefined, body);

const ENABLE = { enabled: true, acceptStatementVersion: HINTS_STATEMENT_VERSION };
const BUDGET = 50_000_000;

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
    const host = name === 'director' ? who('administrator') : undefined;
    people.set(name, await party(partyType, projectRole, companyRoles, host));
  }
  commercial = await startAuthApp({ AI_CLIENT_SECTOR: 'commercial' }, undefined, database);
  government = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the hint switches, through a real session', () => {
  it('start off, without a budget', async () => {
    const response = await get('administrator', TENANT_URL);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      enabled: false,
      monthlyBudgetMicroUsd: 0,
      acceptedStatementVersion: null,
      rowVersion: 1,
    });
    const project = await get('administrator', projectUrl(PROJECT));
    expect(project.json()).toMatchObject({ enabled: false, guestTermsConfirmed: false });
  });

  it.each(OUTSIDERS)('are neither shown to nor changed by the %s', async (name) => {
    for (const url of [TENANT_URL, projectUrl(PROJECT)]) {
      const read = await get(name, url);
      const write = await put(name, url, 1, { enabled: false });
      expect([403, 404], `${name} GET ${url}: ${read.body}`).toContain(read.statusCode);
      expect([403, 404], `${name} PUT ${url}: ${write.body}`).toContain(write.statusCode);
    }
  });

  it('are not turned on before somebody sets a budget', async () => {
    const response = await put('administrator', TENANT_URL, 1, ENABLE);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'AI_BUDGET_REQUIRED' });
  });

  it('cannot be turned on for a government client', async () => {
    const response = await put(
      'administrator',
      TENANT_URL,
      1,
      { ...ENABLE, monthlyBudgetMicroUsd: BUDGET },
      government,
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'AI_GOVERNMENT_APPROVAL_REQUIRED' });
  });

  it('are not turned on for a project of a government client either', async () => {
    const url = projectUrl(PROJECT);

    const response = await put(
      'administrator',
      url,
      1,
      { enabled: true, guestTermsConfirmed: true },
      government,
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'AI_GOVERNMENT_APPROVAL_REQUIRED' });
  });

  it('are turned on with a budget and the statement, and leave the assistant alone', async () => {
    const response = await put('administrator', TENANT_URL, 1, {
      ...ENABLE,
      monthlyBudgetMicroUsd: BUDGET,
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ enabled: true, rowVersion: 2 });
    const assistant = await get('administrator', '/api/v1/ai-settings/assistant');
    expect(assistant.json()).toMatchObject({ enabled: false, rowVersion: 1 });
  });

  it('turn a project on only with its guest terms confirmed, and keep the confirmation', async () => {
    const url = projectUrl(PROJECT);

    const refused = await put('administrator', url, 1, { enabled: true });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'AI_GUEST_TERMS_MISSING' });

    const on = await put('administrator', url, 1, { enabled: true, guestTermsConfirmed: true });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json()).toMatchObject({ enabled: true, guestTermsConfirmed: true, rowVersion: 2 });

    const off = await put('administrator', url, 2, { enabled: false });
    const again = await put('administrator', url, 3, { enabled: true });
    expect(off.statusCode, off.body).toBe(200);
    expect(again.statusCode, again.body).toBe(200);
    const { rows } = await run(
      `select guest_terms_confirmed_by from ai_project_feature_settings
        where project_id = $1 and feature = 'hints'`,
      [PROJECT],
    );
    expect(rows).toEqual([{ guest_terms_confirmed_by: who('administrator').userId }]);
  });

  it('cannot be stored on without the confirmation, whatever the code does', async () => {
    await expect(
      run(
        `update ai_project_feature_settings set guest_terms_confirmed_at = null
          where project_id = $1 and feature = 'hints'`,
        [PROJECT],
      ),
    ).rejects.toThrow(/ai_project_feature_settings_hints_need_guest_terms/u);
  });

  it('are turned off for a government client, whatever was on before', async () => {
    const url = projectUrl(PROJECT);
    const project = (await get('administrator', url)).json<{ rowVersion: number }>();
    const tenant = (await get('administrator', TENANT_URL)).json<{ rowVersion: number }>();

    const offProject = await put(
      'administrator',
      url,
      project.rowVersion,
      { enabled: false },
      government,
    );
    const offTenant = await put(
      'administrator',
      TENANT_URL,
      tenant.rowVersion,
      { enabled: false },
      government,
    );

    for (const response of [offProject, offTenant]) {
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({ enabled: false });
    }
  });

  it('are gone with the module `hints`', async () => {
    const without = await startAuthApp(
      { AI_CLIENT_SECTOR: 'commercial' },
      undefined,
      database,
      [],
      (builder) => {
        builder.overrideProvider(MODULE_SWITCHES).useValue(switchesWithOff('hints'));
      },
    );

    for (const url of [TENANT_URL, projectUrl(PROJECT)]) {
      const read = await get('administrator', url, without);
      const write = await put('administrator', url, 1, { enabled: false }, without);
      for (const response of [read, write]) {
        expect(response.statusCode, `${url}: ${response.body}`).toBe(404);
        expect(response.json()).toMatchObject({ code: 'MODULE_DISABLED' });
      }
    }
    const checks = '/api/v1/ai-settings/hints/checks';
    for (const response of [
      await get('administrator', checks, without),
      await put('administrator', `${checks}/R1-01`, undefined, { state: 'killed' }, without),
    ]) {
      expect(response.statusCode, response.body).toBe(404);
      expect(response.json()).toMatchObject({ code: 'MODULE_DISABLED' });
    }
  });

  it('do not know a project of another tenant', async () => {
    const url = projectUrl(FOREIGN_PROJECT);

    const read = await get('administrator', url);
    const write = await put('administrator', url, 1, { enabled: false });

    expect(read.statusCode, read.body).toBe(404);
    expect(write.statusCode, write.body).toBe(404);
  });
});
