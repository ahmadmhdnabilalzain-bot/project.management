/**
 * Who sees and changes the AI switches, with real sessions: the host's tenant administrator and
 * nobody else, of any company on the project.
 */
import { randomUUID } from 'node:crypto';
import { ASSISTANT_STATEMENT_VERSION } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssistantBudgetExhaustedError } from '../../../src/modules/assistant/assistant.errors.js';
import { AiBudgetRepository } from '../../../src/modules/assistant/budget/budget.repository.js';
import { AiBudgetService } from '../../../src/modules/assistant/budget/budget.service.js';
import { AuditWriter } from '../../../src/platform/audit/audit-writer.js';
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

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_TENANT = randomUUID();
const FOREIGN_PROJECT = randomUUID();
const TENANT_URL = '/api/v1/ai-settings/assistant';
const projectUrl = (project: string) => `/api/v1/projects/${project}/ai-settings/assistant`;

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

const current = async (url: string) =>
  (await get('administrator', url)).json<{ rowVersion: number; enabled: boolean }>();

const ENABLE = {
  enabled: true,
  acceptStatementVersion: ASSISTANT_STATEMENT_VERSION,
  monthlyBudgetMicroUsd: 150_000_000,
};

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

describe('the AI switches, through a real session', () => {
  it('are off until somebody turns them on', async () => {
    const response = await get('administrator', TENANT_URL);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      enabled: false,
      maxClass: 'S1',
      governmentLocked: false,
      acceptedStatementVersion: null,
      rowVersion: 1,
    });
    expect(response.headers.etag).toBe('"1"');
  });

  it.each(OUTSIDERS)('are neither shown to nor changed by the %s', async (name) => {
    for (const url of [TENANT_URL, projectUrl(PROJECT)]) {
      const read = await get(name, url);
      const write = await put(name, url, 1, { enabled: false });
      expect([403, 404], `${name} GET ${url}: ${read.body}`).toContain(read.statusCode);
      expect([403, 404], `${name} PUT ${url}: ${write.body}`).toContain(write.statusCode);
    }
  });

  it.each([
    [
      'without the statement',
      { enabled: true, monthlyBudgetMicroUsd: 150_000_000 },
      'AI_STATEMENT_NOT_ACCEPTED',
    ],
    [
      'with an old statement',
      { ...ENABLE, acceptStatementVersion: '2026-01' },
      'AI_STATEMENT_NOT_ACCEPTED',
    ],
    ['without a budget', { ...ENABLE, monthlyBudgetMicroUsd: 0 }, 'AI_BUDGET_REQUIRED'],
    [
      'before any amount was named, since none is set for a new installation',
      { enabled: true, acceptStatementVersion: ASSISTANT_STATEMENT_VERSION },
      'AI_BUDGET_REQUIRED',
    ],
    ['with personal data of class S3', { maxClass: 'S3' }, 'AI_CLASS_NOT_ALLOWED'],
  ])('refuse to be turned on %s', async (_name, body, code) => {
    const response = await put('administrator', TENANT_URL, 1, body);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code });
    expect(await current(TENANT_URL)).toMatchObject({ enabled: false, rowVersion: 1 });
  });

  it('need the version that is current', async () => {
    const without = await put('administrator', TENANT_URL, undefined, ENABLE);
    const stale = await put('administrator', TENANT_URL, 7, ENABLE);

    expect(without.statusCode).toBe(428);
    expect(stale.statusCode).toBe(409);
  });

  it('are turned on by the host’s administrator, with who accepted the statement', async () => {
    const response = await put('administrator', TENANT_URL, 1, ENABLE);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ enabled: true, rowVersion: 2 });
    const { rows } = await run(
      `select accepted_by, statement_version from ai_feature_settings where tenant_id = $1`,
      [TENANT],
    );
    expect(rows).toEqual([
      {
        accepted_by: who('administrator').userId,
        statement_version: ASSISTANT_STATEMENT_VERSION,
      },
    ]);
    const audit = await run(
      `select actor_id from audit_event where tenant_id = $1 and action = 'ai.setting.changed'`,
      [TENANT],
    );
    expect(audit.rows).toEqual([{ actor_id: who('administrator').userId }]);
  });

  it('apply a lowered budget to this month, never below what is reserved and spent', async () => {
    const budget = new AiBudgetService({
      database,
      repository: new AiBudgetRepository(),
      audit: new AuditWriter(),
    });
    const turn = () => ({
      tenantId: TENANT,
      turnId: randomUUID(),
      userId: who('administrator').userId,
    });
    const limit = async (): Promise<number> =>
      Number(
        (
          await fixture.adminPool.query<{ limit: string }>(
            `select limit_micro_usd as limit from ai_budget_periods where tenant_id = $1`,
            [TENANT],
          )
        ).rows[0]?.limit,
      );
    const lower = async (monthlyBudgetMicroUsd: number) => {
      const { rowVersion } = await current(TENANT_URL);
      return put('administrator', TENANT_URL, rowVersion, { monthlyBudgetMicroUsd });
    };
    const spent = turn();
    await budget.reserve(spent, 400);
    await budget.settle(spent, 300);
    await budget.reserve(turn(), 500);

    expect((await lower(2_000)).statusCode).toBe(200);
    expect(await limit()).toBe(2_000);

    expect((await lower(100)).statusCode).toBe(200);
    expect(await limit()).toBe(800);
    await expect(budget.reserve(turn(), 1)).rejects.toThrow(AssistantBudgetExhaustedError);
    await run(`delete from ai_budget_reservations`);
    await run(`delete from ai_budget_periods`);
  });

  it('refuse a negative budget as a request that is not valid', async () => {
    const { rowVersion } = await current(TENANT_URL);

    const response = await put('administrator', TENANT_URL, rowVersion, {
      monthlyBudgetMicroUsd: -1,
    });

    expect(response.statusCode, response.body).toBe(400);
  });

  it('leave in the audit log the state before and after a change', async () => {
    const { rowVersion } = await current(TENANT_URL);
    const changes = async () =>
      (
        await fixture.adminPool.query<{ before: string; after: string }>(
          `select before_hash as before, after_hash as after from audit_event
            where tenant_id = $1 and action = 'ai.setting.changed' order by seq`,
          [TENANT],
        )
      ).rows;
    const earlier = await changes();

    const changed = await put('administrator', TENANT_URL, rowVersion, { retentionDays: 14 });

    expect(changed.statusCode, changed.body).toBe(200);
    const rows = (await changes()).slice(earlier.length);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.before).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]?.after).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]?.after).not.toBe(rows[0]?.before);
  });

  it('cannot be turned on for a government client, which also shows as off', async () => {
    const { rowVersion } = await current(TENANT_URL);

    const shown = await get('administrator', TENANT_URL, government);
    const enable = await put('administrator', TENANT_URL, rowVersion, ENABLE, government);

    expect(shown.json()).toMatchObject({ enabled: false, governmentLocked: true });
    expect(enable.statusCode, enable.body).toBe(422);
    expect(enable.json()).toMatchObject({ code: 'AI_GOVERNMENT_APPROVAL_REQUIRED' });
  });

  it('switch one project off and on', async () => {
    const url = projectUrl(PROJECT);
    expect(await current(url)).toMatchObject({ enabled: true, rowVersion: 1 });

    const off = await put('administrator', url, 1, { enabled: false });

    expect(off.statusCode, off.body).toBe(200);
    expect(await current(url)).toMatchObject({ enabled: false, rowVersion: 2 });
  });

  it('do not know a project of another tenant', async () => {
    const url = projectUrl(FOREIGN_PROJECT);

    const read = await get('administrator', url);
    const write = await put('administrator', url, 1, { enabled: false });

    expect(read.statusCode, read.body).toBe(404);
    expect(write.statusCode, write.body).toBe(404);
    const { rows } = await run(`select 1 from ai_project_feature_settings where project_id = $1`, [
      FOREIGN_PROJECT,
    ]);
    expect(rows).toEqual([]);
  });
});
