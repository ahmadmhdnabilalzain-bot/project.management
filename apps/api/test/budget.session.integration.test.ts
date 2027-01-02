/**
 * Cost codes and budget through real sessions (`docs/design/commercial.md`, slice C-5): each
 * company reads and writes its own, and no other company reads any of it.
 */
import { type Budget, BUDGET_LIST_MAX } from '@pm/contracts';
import { sql } from 'drizzle-orm';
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
import { type Person, seatsOn } from './support/seats.js';
import { startWorkflowPostgres } from './support/workflow-postgres.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const BUDGET = `${BASE}/budget`;
const CODES = `${BUDGET}/cost-codes`;
const AMOUNT = 987_654_321_377;

let fixture: Awaited<ReturnType<typeof startWorkflowPostgres>>;
let database: Database;
let app: StartedAuthApp;
const logLines: string[] = [];

const who = {} as Record<
  'developer' | 'controller' | 'accountant' | 'consultant' | 'rival' | 'foreman',
  Person
>;
let mainContractId: string;
let subcontractId: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const browsers = new Map<Person, Browser>();

async function browserOf(person: Person): Promise<Browser> {
  const known = browsers.get(person);
  if (known !== undefined) return known;
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  browsers.set(person, browser);
  return browser;
}

async function call(
  person: Person,
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  options: { body?: object; version?: number; key?: string } = {},
) {
  const browser = await browserOf(person);
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(method === 'POST' ? { 'idempotency-key': `"${options.key ?? randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(method, url, method === 'GET' ? {} : headers, undefined, options.body);
}

async function read(person: Person): Promise<Budget> {
  const response = await call(person, 'GET', BUDGET);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  return response.json<Budget>();
}

const codeBody = (code: string, budgetMinor = AMOUNT) => ({
  code,
  name: 'Concrete works',
  budgetMinor,
  currency: 'AED',
});

async function addCode(person: Person, code: string, budgetMinor?: number): Promise<string> {
  const response = await call(person, 'POST', CODES, { body: codeBody(code, budgetMinor) });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
}

const setRole = (person: Person, role: string) =>
  run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );

async function company(person: Person, partyType: string, role: string, name: string) {
  await run(`update organisations set party_types = array[$2], legal_name_en = $3 where id = $1`, [
    person.organisationId,
    partyType,
    name,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await setRole(person, role);
}

/** A subcontractor on record, without a login (L-061). */
async function subcontractor(): Promise<{ readonly participantId: string }> {
  const organisationId = randomUUID();
  const participantId = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Blockwork Co', array['domestic_subcontractor'])`,
    [organisationId, TENANT],
  );
  await run(
    `insert into participants
       (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $4, 'domestic_subcontractor', 'record_only', 'active')`,
    [participantId, TENANT, PROJECT, organisationId],
  );
  return { participantId };
}

/** A contract written straight into the tables, as its trigger asks: under the project's scope. */
async function contract(
  kind: 'main' | 'subcontract',
  reference: string,
  employer: Person,
  contractor: { readonly participantId: string },
  parent: string | null = null,
): Promise<string> {
  const id = randomUUID();
  const admin = await fixture.adminPool.connect();
  try {
    await admin.query('begin');
    await admin.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
              set_config('app.participant_id', $3, true)`,
      [TENANT, PROJECT, employer.participantId],
    );
    await admin.query(
      `insert into contract (id, tenant_id, project_id, kind, reference, created_by_participant_id, parent_contract_id)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [id, TENANT, PROJECT, kind, reference, employer.participantId, parent],
    );
    await admin.query(
      `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
       values ($1, $2, $3, $4, 'employer'), ($1, $2, $3, $5, 'contractor')`,
      [TENANT, PROJECT, id, employer.participantId, contractor.participantId],
    );
    await admin.query('commit');
  } finally {
    admin.release();
  }
  return id;
}

beforeAll(async () => {
  fixture = await startWorkflowPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const people = seatsOn(run, TENANT);
  who.developer = await people.seat(PROJECT);
  who.controller = await people.seat(PROJECT);
  who.consultant = await people.seat(PROJECT);
  who.rival = await people.seat(PROJECT);
  await company(who.developer, 'developer', 'developer_finance', 'Cedar Developments');
  await company(who.controller, 'main_contractor', 'cost_controller', 'Ironbark');
  await company(who.consultant, 'lead_consultant', 'consultant_quantity_surveyor', 'Keystone');
  await company(who.rival, 'enabling_contractor', 'cost_controller', 'Rival');
  who.accountant = await people.colleague(PROJECT, who.controller, 'project_accountant');
  await setRole(who.accountant, 'project_accountant');
  who.foreman = await people.colleague(PROJECT, who.controller, 'foreman');
  await setRole(who.foreman, 'foreman');

  database = fixture.createAppDatabase(6);
  app = await startAuthApp(
    { LOG_LEVEL: 'trace' },
    { write: (line) => logLines.push(line) },
    database,
  );
  mainContractId = await contract('main', 'MAIN-1', who.developer, who.controller);
  subcontractId = await contract(
    'subcontract',
    'SUB-1',
    who.controller,
    await subcontractor(),
    mainContractId,
  );
}, 240_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

let codeId: string;

describe('a company’s budget', () => {
  it('starts empty, with the contracts it may commit', async () => {
    const budget = await read(who.controller);
    expect(budget).toMatchObject({ currency: null, items: [], canEdit: true });
    expect(budget.contractChoices.map((row) => row.reference)).toEqual(['SUB-1']);
    expect((await read(who.developer)).contractChoices.map((row) => row.reference)).toEqual([
      'MAIN-1',
    ]);
  });

  it('records a code once, whatever is sent again', async () => {
    const key = randomUUID();
    const body = codeBody('03.10');
    const first = await call(who.controller, 'POST', CODES, { body, key });
    const again = await call(who.controller, 'POST', CODES, { body, key });
    expect([first.statusCode, again.statusCode], first.body).toEqual([201, 201]);
    codeId = first.json<{ id: string }>().id;
    expect(again.json()).toEqual({ id: codeId });

    const twice = await call(who.controller, 'POST', CODES, { body: codeBody('03.10') });
    expect([twice.statusCode, twice.json<{ code: string }>().code]).toEqual([
      422,
      'BUDGET_CODE_TAKEN',
    ]);
    const other = await call(who.controller, 'POST', CODES, {
      body: { ...codeBody('04'), currency: 'USD' },
    });
    expect([other.statusCode, other.json<{ code: string }>().code]).toEqual([
      422,
      'BUDGET_CURRENCY_MISMATCH',
    ]);
    expect((await read(who.controller)).items.map((row) => row.code)).toEqual(['03.10']);
  });

  it('commits a subcontract on a code and says what is left to complete', async () => {
    const set = await call(who.controller, 'PUT', `${CODES}/${codeId}`, {
      body: { code: '03.10', name: 'Concrete', budgetMinor: 900, forecastMinor: 1000 },
      version: 1,
    });
    expect([set.statusCode, set.headers.etag], set.body).toEqual([204, '"2"']);
    const commit = await call(who.controller, 'PUT', `${CODES}/${codeId}/commitments`, {
      body: { allocations: [{ contractId: subcontractId, amountMinor: 1200 }] },
      version: 2,
    });
    expect([commit.statusCode, commit.headers.etag], commit.body).toEqual([204, '"3"']);

    const budget = await read(who.accountant);
    expect(budget.canEdit).toBe(false);
    expect(budget.contractChoices).toEqual([]);
    expect(budget.currency).toBe('AED');
    expect(budget.items).toEqual([
      expect.objectContaining({
        code: '03.10',
        budgetMinor: 900,
        forecastMinor: 1000,
        committedMinor: 1200,
        toCompleteMinor: -200,
        rowVersion: 3,
        allocations: [
          { contractId: subcontractId, reference: 'SUB-1', title: null, amountMinor: 1200 },
        ],
      }),
    ]);
    expect(budget.totals).toEqual({
      budgetMinor: 900,
      committedMinor: 1200,
      forecastMinor: 1000,
      codesWithoutForecast: 0,
    });

    const cleared = await call(who.controller, 'PUT', `${CODES}/${codeId}/commitments`, {
      body: { allocations: [] },
      version: 3,
    });
    expect(cleared.statusCode, cleared.body).toBe(204);
    expect((await read(who.controller)).items[0]).toMatchObject({
      committedMinor: 0,
      allocations: [],
    });
  });

  it('commits only a contract the company is the employer of', async () => {
    for (const contractId of [mainContractId, randomUUID()]) {
      const refused = await call(who.controller, 'PUT', `${CODES}/${codeId}/commitments`, {
        body: { allocations: [{ contractId, amountMinor: 5 }] },
        version: 4,
      });
      expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([
        422,
        'BUDGET_CONTRACT_INVALID',
      ]);
    }
  });

  it('refuses a stale version, and a code another one has', async () => {
    const stale = await call(who.controller, 'PUT', `${CODES}/${codeId}`, {
      body: { code: '03.10', name: 'Concrete', budgetMinor: 1 },
      version: 1,
    });
    expect(stale.statusCode, stale.body).toBe(409);
    await addCode(who.controller, '05');
    const taken = await call(who.controller, 'PUT', `${CODES}/${codeId}`, {
      body: { code: '05', name: 'Concrete', budgetMinor: 1 },
      version: 4,
    });
    expect(taken.json<{ code: string }>().code).toBe('BUDGET_CODE_TAKEN');
  });
});

describe('the walls', () => {
  it('give every other company its own budget and nothing of this one', async () => {
    for (const person of [who.developer, who.rival]) {
      const budget = await read(person);
      expect([budget.items, budget.currency]).toEqual([[], null]);
      const update = await call(person, 'PUT', `${CODES}/${codeId}`, {
        body: { code: '03.10', name: 'Taken', budgetMinor: 1 },
        version: 4,
      });
      expect(update.statusCode, update.body).toBe(404);
      const commit = await call(person, 'PUT', `${CODES}/${codeId}/commitments`, {
        body: { allocations: [] },
        version: 4,
      });
      expect(commit.statusCode, commit.body).toBe(404);
    }
    // The same characters are free to another company.
    await addCode(who.developer, '03.10', 5);
    expect((await read(who.controller)).items).toHaveLength(2);
  });

  it('refuse a person whose role holds no budget permission', async () => {
    for (const person of [who.consultant, who.foreman]) {
      expect((await call(person, 'GET', BUDGET)).statusCode).toBe(403);
      expect((await call(person, 'POST', CODES, { body: codeBody('09') })).statusCode).toBe(403);
    }
    expect((await call(who.accountant, 'POST', CODES, { body: codeBody('09') })).statusCode).toBe(
      403,
    );
    const update = await call(who.accountant, 'PUT', `${CODES}/${codeId}`, {
      body: { code: '03.10', name: 'Concrete', budgetMinor: 1 },
      version: 4,
    });
    expect(update.statusCode).toBe(403);
  });

  it('hold in the database against another company’s row', async () => {
    const scope = {
      tenantId: TENANT,
      projectId: PROJECT,
      participantId: who.rival.participantId,
      partyOrgId: who.rival.organisationId,
    };
    await database.withScope(scope, async (tx) => {
      const seen = await tx.execute(sql`select id from cost_code`);
      expect(seen.rows).toEqual([]);
    });
    await expect(
      database.withScope(scope, (tx) =>
        tx.execute(sql`insert into cost_budget (tenant_id, project_id, owner_org_id, currency)
                       values (${TENANT}, ${PROJECT}, ${who.foreman.organisationId}, 'AED')`),
      ),
    ).rejects.toThrow();
  });
});

describe('a developer’s commitments', () => {
  it('commits a developer’s main contract, not only subcontracts', async () => {
    const code = await addCode(who.developer, 'D-01');
    const commit = await call(who.developer, 'PUT', `${CODES}/${code}/commitments`, {
      body: { allocations: [{ contractId: mainContractId, amountMinor: 700 }] },
      version: 1,
    });
    expect(commit.statusCode, commit.body).toBe(204);
    const budget = await read(who.developer);
    expect(budget.totals.committedMinor).toBe(700);
    expect(budget.items.find((row) => row.code === 'D-01')?.allocations).toEqual([
      expect.objectContaining({ reference: 'MAIN-1', amountMinor: 700 }),
    ]);
    expect(JSON.stringify(await read(who.controller))).not.toContain('MAIN-1');
  });
});

describe('the amounts', () => {
  it('reach no log line, no audit entry, no event and no stored replay', async () => {
    const { rows } = await run(
      `select (select coalesce(string_agg(row_to_json(a)::text, ''), '') from audit_event a)
           || (select coalesce(string_agg(payload::text, ''), '') from outbox_event)
           || (select coalesce(string_agg(row_to_json(k)::text, ''), '') from idempotency_key k)
           as written`,
    );
    const everywhere = `${logLines.join('')}${(rows[0] as { written: string }).written}`;
    expect(logLines.length).toBeGreaterThan(0);
    expect(everywhere).not.toContain(String(AMOUNT));
  });
});

const waitingOnALock = async () => {
  const { rows } = await run(
    `select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock'`,
  );
  return (rows[0] as { waiting: number }).waiting;
};

// Last in the file: these fill the accountant's and the foreman's budgets and move roles.
describe('writes that meet each other or fail', () => {
  const change = (person: Person, id: string, name: string, version: number) =>
    call(person, 'PUT', `${CODES}/${id}`, {
      body: { code: 'R-1', name, budgetMinor: AMOUNT },
      version,
    });

  it('lets one of two changes of the same version through', async () => {
    const id = await addCode(who.rival, 'R-1');
    const answers = await Promise.all([
      change(who.rival, id, 'First', 1),
      change(who.rival, id, 'Second', 1),
    ]);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([204, 409]);
  });

  it('waits for a change in progress and then answers that its version is old', async () => {
    const id = (await read(who.rival)).items[0]?.id ?? '';
    const other = await fixture.adminPool.connect();
    try {
      await other.query('begin');
      await other.query(`update cost_code set name = 'Elsewhere' where id = $1`, [id]);
      const answer = change(who.rival, id, 'Late', 2);
      // Committed only once the request stands behind the row, or the two never meet.
      await expect.poll(waitingOnALock, { timeout: 10_000 }).toBeGreaterThan(0);
      await other.query('commit');
      expect((await answer).statusCode).toBe(409);
    } finally {
      other.release();
    }
    expect((await read(who.rival)).items[0]?.name).toBe('Elsewhere');
  });

  it('logs no amount when the database refuses a write', async () => {
    // A refusal of the row itself: the driver's error then names the row's values.
    const refusedLog = async (table: string, rule: string, send: () => ReturnType<typeof call>) => {
      const before = logLines.length;
      await run(`alter table ${table} add constraint refuse_write check (${rule}) not valid`);
      try {
        expect((await send()).statusCode).toBe(500);
      } finally {
        await run(`alter table ${table} drop constraint refuse_write`);
      }
      const logged = logLines.slice(before).join('');
      expect(logged).toContain('The budget could not be stored (23514)');
      expect(logged).not.toContain(String(AMOUNT));
    };

    const id = (await read(who.rival)).items[0]?.id ?? '';
    await refusedLog('cost_code', `name <> 'Third'`, () => change(who.rival, id, 'Third', 3));
    await refusedLog('cost_code', `code <> 'R-9'`, () =>
      call(who.rival, 'POST', CODES, { body: codeBody('R-9') }),
    );
    const developerCode = await addCode(who.developer, 'R-3');
    await refusedLog('commitment_allocation', 'amount_minor < 0', () =>
      call(who.developer, 'PUT', `${CODES}/${developerCode}/commitments`, {
        body: { allocations: [{ contractId: mainContractId, amountMinor: AMOUNT }] },
        version: 1,
      }),
    );
  });

  it('holds the limit of codes against two at once', async () => {
    await addCode(who.developer, 'L-0');
    await run(
      `insert into cost_code
         (id, tenant_id, project_id, owner_org_id, code, name, budget_minor, updated_by)
       select gen_random_uuid(), tenant_id, project_id, owner_org_id, 'F-' || n, name, 0, updated_by
         from cost_code, generate_series(1, $2::int) as n
        where owner_org_id = $1 and code = 'L-0'`,
      [
        who.developer.organisationId,
        BUDGET_LIST_MAX - 1 - (await read(who.developer)).items.length,
      ],
    );
    const answers = await Promise.all(
      ['L-1', 'L-2'].map((code) => call(who.developer, 'POST', CODES, { body: codeBody(code) })),
    );
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 422]);
    expect((await read(who.developer)).items).toHaveLength(BUDGET_LIST_MAX);
  });

  it('gives no stored answer to whoever lost the permission since', async () => {
    const sent = { body: codeBody('R-2'), key: randomUUID() };
    expect((await call(who.rival, 'POST', CODES, sent)).statusCode).toBe(201);
    await setRole(who.rival, 'accountant');
    expect((await call(who.rival, 'POST', CODES, sent)).statusCode).toBe(403);
  });
});
