/**
 * The hint switches, with real sessions (AC-AH-9 to 12 and 14): the host's tenant administrator
 * and nobody else; off for a government client; on for a project only with the guest terms.
 */
import { randomUUID } from 'node:crypto';
import { HINTS_STATEMENT_VERSION } from '@pm/contracts';
import { MODULE_SWITCHES } from '../../src/platform/modules/module-switches.token.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { switchesWithOff } from '../support/module-switches.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { type Person, seatsOn } from '../support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const TENANT_URL = '/api/v1/ai-settings/hints';
const PROJECT_URL = `/api/v1/projects/${PROJECT}/ai-settings/hints`;

let fixture: MigratedPostgres;
let database: Database;
let commercial: StartedAuthApp;
let government: StartedAuthApp;
const people = new Map<string, Person>();

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** name, party type, project role, company roles */
const PARTIES = [
  ['administrator', 'developer', 'developer_representative', ['tenant_admin']],
  ['contractor', 'main_contractor', 'project_manager', ['organisation_admin']],
  ['consultant', 'supervision_consultant', 'resident_engineer', ['organisation_admin']],
] as const;
const OUTSIDERS = PARTIES.slice(1).map(([name]) => name);

async function party(
  partyType: string,
  projectRole: string,
  companyRoles: readonly string[],
): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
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

async function as(name: string, app: StartedAuthApp): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(who(name).subject);
  return browser;
}

const get = async (name: string, url: string, app = commercial) =>
  (await as(name, app)).request('GET', url);

const put = async (name: string, url: string, rowVersion: number, body: object, app = commercial) =>
  (await as(name, app)).request(
    'PUT',
    url,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'if-match': `"${rowVersion}"` },
    undefined,
    body,
  );

const ON = { enabled: true, guestTermsConfirmed: true };

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  for (const [name, partyType, projectRole, companyRoles] of PARTIES) {
    people.set(name, await party(partyType, projectRole, companyRoles));
  }
  commercial = await startAuthApp({ AI_CLIENT_SECTOR: 'commercial' }, undefined, database);
  government = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the hint switches, through a real session', () => {
  it('are off until somebody turns them on', async () => {
    expect((await get('administrator', TENANT_URL)).json()).toMatchObject({
      enabled: false,
      statementVersion: HINTS_STATEMENT_VERSION,
      rowVersion: 1,
    });
    expect((await get('administrator', PROJECT_URL)).json()).toEqual({
      projectId: PROJECT,
      enabled: false,
      guestTermsConfirmed: false,
      rowVersion: 1,
    });
  });

  it.each(OUTSIDERS)('are neither shown to nor changed by the %s', async (name) => {
    for (const url of [TENANT_URL, PROJECT_URL]) {
      const read = await get(name, url);
      const write = await put(name, url, 1, url === PROJECT_URL ? ON : { enabled: false });
      expect([403, 404], `${name} GET ${url}: ${read.body}`).toContain(read.statusCode);
      expect([403, 404], `${name} PUT ${url}: ${write.body}`).toContain(write.statusCode);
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
    for (const url of [TENANT_URL, PROJECT_URL]) {
      const read = await get('administrator', url, without);
      const body = url === PROJECT_URL ? ON : { enabled: false };
      const write = await put('administrator', url, 1, body, without);
      for (const response of [read, write]) {
        const said = { status: response.statusCode, code: response.json<{ code: string }>().code };
        expect(said, `${url}: ${response.body}`).toEqual({ status: 404, code: 'MODULE_DISABLED' });
      }
    }
  });

  it('are locked for a government client, whatever is sent', async () => {
    const tenant = await put(
      'administrator',
      TENANT_URL,
      1,
      {
        enabled: true,
        acceptStatementVersion: HINTS_STATEMENT_VERSION,
        monthlyBudgetMicroUsd: 150_000_000,
      },
      government,
    );
    const project = await put('administrator', PROJECT_URL, 1, ON, government);

    for (const response of [tenant, project]) {
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code: 'AI_GOVERNMENT_APPROVAL_REQUIRED' });
    }
  });

  it('do not switch the installation on without a budget and the statement', async () => {
    const statement = { acceptStatementVersion: HINTS_STATEMENT_VERSION };
    const refused = [
      [{ enabled: true, ...statement }, 'AI_BUDGET_REQUIRED'],
      [{ enabled: true, monthlyBudgetMicroUsd: 150_000_000 }, 'AI_STATEMENT_NOT_ACCEPTED'],
    ] as const;

    for (const [body, code] of refused) {
      const response = await put('administrator', TENANT_URL, 1, body);
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code });
    }
  });

  it('switch the installation on for hints alone, leaving the assistant off', async () => {
    const response = await put('administrator', TENANT_URL, 1, {
      enabled: true,
      acceptStatementVersion: HINTS_STATEMENT_VERSION,
      monthlyBudgetMicroUsd: 150_000_000,
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ enabled: true, rowVersion: 2 });
    expect((await get('administrator', '/api/v1/ai-settings/assistant')).json()).toMatchObject({
      enabled: false,
      rowVersion: 1,
    });
    const { rows } = await run(
      `select feature, enabled from ai_feature_settings where tenant_id = $1`,
      [TENANT],
    );
    expect(rows).toEqual([{ feature: 'hints', enabled: true }]);
  });

  it('do not switch a project on without the guest terms', async () => {
    const response = await put('administrator', PROJECT_URL, 1, {
      enabled: true,
      guestTermsConfirmed: false,
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'AI_GUEST_TERMS_MISSING' });
    expect((await get('administrator', PROJECT_URL)).json()).toMatchObject({ enabled: false });
  });

  it('answer 404 for a project that is not there, and write nothing', async () => {
    const url = `/api/v1/projects/${randomUUID()}/ai-settings/hints`;

    for (const response of [
      await get('administrator', url),
      await put('administrator', url, 1, ON),
    ]) {
      expect(response.statusCode, response.body).toBe(404);
    }
  });

  it('switch a project on with who confirmed them, and forget it when withdrawn', async () => {
    const on = await put('administrator', PROJECT_URL, 1, ON);
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json()).toMatchObject({ enabled: true, guestTermsConfirmed: true, rowVersion: 2 });
    const confirmed = `select guest_terms_confirmed_by as by from ai_hint_project_settings`;
    expect((await run(confirmed)).rows).toEqual([{ by: who('administrator').userId }]);

    const stale = await put('administrator', PROJECT_URL, 1, ON);
    expect(stale.statusCode).toBe(409);

    // The same installation, read once it serves a government client: nothing is on.
    for (const url of [TENANT_URL, PROJECT_URL]) {
      expect((await get('administrator', url, government)).json()).toMatchObject({
        enabled: false,
      });
    }

    const off = await put('administrator', PROJECT_URL, 2, {
      enabled: false,
      guestTermsConfirmed: false,
    });
    expect(off.json()).toMatchObject({ enabled: false, guestTermsConfirmed: false });
    expect((await run(confirmed)).rows).toEqual([{ by: null }]);
  });
});
