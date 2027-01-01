/**
 * The risk register as signed-in people use it: each company keeps its own register, shares a risk
 * to be read, and keeps the cost to itself. Real application, sessions, tables and row-level
 * security; only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { RiskDetail, RiskList } from '@pm/contracts';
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
const RISKS = `/api/v1/projects/${PROJECT}/risks`;
/** Digits that occur nowhere else, so that a search of the whole database can find them. */
const COST = 987_654_321_377;
const CONTINGENCY = 123_456_789_533;

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
let fixture: Fixture;
let app: StartedAuthApp;
let database: Database;

type Who = 'client' | 'consultant' | 'contractor' | 'director' | 'rival' | 'outsider';
const who = {} as Record<Who, Person>;
/** The four companies that keep a register. */
const COMPANIES = ['client', 'consultant', 'contractor', 'rival'] as const;
const browsers = new Map<Person, Browser>();
const logLines: string[] = [];

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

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
  options: { readonly body?: object; readonly version?: number } = {},
) {
  const browser = await browserOf(person);
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(method === 'POST' ? { 'idempotency-key': `"${randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(method, url, method === 'GET' ? {} : headers, undefined, options.body);
}

const RISK = { category: 'design', probability: 4, impact: 3 } as const;

async function create(person: Person, title: string): Promise<RiskDetail> {
  const response = await call(person, 'POST', RISKS, { body: { ...RISK, title } });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<RiskDetail>();
}

const list = async (person: Person): Promise<RiskList> => {
  const response = await call(person, 'GET', RISKS);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RiskList>();
};

const titles = async (person: Person) => (await list(person)).items.map((item) => item.title);

const read = async (person: Person, id: string): Promise<RiskDetail> => {
  const response = await call(person, 'GET', `${RISKS}/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RiskDetail>();
};

const share = async (owner: Person, id: string, ...companies: Person[]) => {
  const response = await call(owner, 'PUT', `${RISKS}/${id}/shares`, {
    body: { organisationIds: companies.map((person) => person.organisationId) },
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RiskDetail>();
};

const setCost = (person: Person, id: string, version?: number) =>
  call(person, 'PUT', `${RISKS}/${id}/cost`, {
    body: { currency: 'AED', costImpactMinor: COST, contingencyMinor: CONTINGENCY },
    ...(version === undefined ? {} : { version }),
  });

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

const setRole = (person: Person, role: string) =>
  run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );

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
  who.client = await people.seat(PROJECT);
  who.consultant = await people.seat(PROJECT);
  who.contractor = await people.seat(PROJECT);
  who.rival = await people.seat(PROJECT);
  await company(who.client, 'developer', 'development_manager', 'Cedar Developments');
  await company(who.consultant, 'lead_consultant', 'consultant_quantity_surveyor', 'Keystone');
  await company(who.contractor, 'main_contractor', 'project_manager', 'Ironbark');
  await company(who.rival, 'enabling_contractor', 'project_manager', 'Rival');
  // A colleague who may edit a risk and not close it, and one who may not see the register.
  who.director = await people.colleague(PROJECT, who.client, 'project_director');
  await setRole(who.director, 'project_director');
  who.outsider = await people.colleague(PROJECT, who.client, 'developer_finance');
  await setRole(who.outsider, 'developer_finance');

  database = fixture.createAppDatabase(6);
  app = await startAuthApp(
    { LOG_LEVEL: 'trace' },
    { write: (line) => logLines.push(line) },
    database,
  );
}, 240_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('each company’s own register', () => {
  const made: Partial<Record<Who, RiskDetail>> = {};

  it('is numbered from one for each company and seen by that company only', async () => {
    for (const name of COMPANIES) made[name] = await create(who[name], `Risk of the ${name}`);

    for (const name of COMPANIES) {
      expect(made[name]).toMatchObject({ riskNo: 1, own: true, score: 12, status: 'open' });
      expect(await titles(who[name])).toEqual([`Risk of the ${name}`]);
    }
    for (const name of COMPANIES) {
      for (const other of COMPANIES.filter((candidate) => candidate !== name)) {
        const response = await call(who[name], 'GET', `${RISKS}/${made[other]?.id ?? ''}`);
        expect(response.statusCode, `${name} reads ${other}`).toBe(404);
      }
    }
    // The same company's next risk follows its own count.
    expect((await create(who.contractor, 'A second one')).riskNo).toBe(2);
  });

  it('is refused to a person whose role does not hold the register', async () => {
    for (const [method, url] of [
      ['GET', RISKS],
      ['GET', `${RISKS}/${made.client?.id ?? ''}`],
      ['GET', `${RISKS}/${made.client?.id ?? ''}/cost`],
    ] as const) {
      expect((await call(who.outsider, method, url)).statusCode, url).toBe(403);
    }
    const creation = await call(who.outsider, 'POST', RISKS, {
      body: { ...RISK, title: 'Refused' },
    });
    expect(creation.statusCode, creation.body).toBe(403);
  });

  it('refuses text that states an amount', async () => {
    const response = await call(who.contractor, 'POST', RISKS, {
      body: { ...RISK, title: 'Penalty of AED 250,000' },
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    expect(response.body).not.toContain('250,000');
    for (const field of ['description', 'mitigation']) {
      const refused = await call(who.contractor, 'POST', RISKS, {
        body: { ...RISK, title: 'Penalty', [field]: 'Up to AED 250,000' },
      });
      expect(refused.json(), field).toMatchObject({ code: 'MONEY_IN_TEXT' });
    }
    const risk = await create(who.contractor, 'Penalty clause');
    const url = `${RISKS}/${risk.id}`;
    const edit = await call(who.contractor, 'PUT', url, {
      body: { ...RISK, title: 'Penalty clause', mitigation: 'Cap it at AED 250,000' },
      version: risk.rowVersion,
    });
    const close = await call(who.contractor, 'POST', `${url}/close`, {
      body: { note: 'Settled for AED 250,000' },
      version: risk.rowVersion,
    });
    expect(edit.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    expect(close.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
  });
});

describe('a shared risk', () => {
  let id: string;

  beforeAll(async () => {
    id = (await create(who.contractor, 'Late steel')).id;
    expect((await setCost(who.contractor, id)).statusCode).toBe(204);
  });

  it('is read by the companies named, and changed by its owner only', async () => {
    const shared = await share(who.contractor, id, who.client, who.consultant);
    expect(shared.sharedWith.map((entry) => entry.organisationName)).toEqual([
      'Cedar Developments',
      'Keystone',
    ]);

    for (const person of [who.client, who.consultant]) {
      const seen = await read(person, id);
      expect(seen).toMatchObject({ own: false, canEdit: false, canClose: false, sharedWith: [] });
      expect(await titles(person)).toContain('Late steel');
      const edit = await call(person, 'PUT', `${RISKS}/${id}`, {
        body: { ...RISK, title: 'Changed by a reader' },
        version: seen.rowVersion,
      });
      const close = await call(person, 'POST', `${RISKS}/${id}/close`, {
        body: { note: 'Gone' },
        version: seen.rowVersion,
      });
      const reshare = await call(person, 'PUT', `${RISKS}/${id}/shares`, {
        body: { organisationIds: [who.rival.organisationId] },
      });
      expect([edit.statusCode, close.statusCode, reshare.statusCode]).toEqual([403, 403, 403]);
    }
    expect((await call(who.rival, 'GET', `${RISKS}/${id}`)).statusCode).toBe(404);
    expect((await read(who.contractor, id)).title).toBe('Late steel');
  });

  it('never gives its cost to anyone but its owner', async () => {
    const mine = await call(who.contractor, 'GET', `${RISKS}/${id}/cost`);
    expect(mine.json()).toEqual({
      currency: 'AED',
      costImpactMinor: COST,
      contingencyMinor: CONTINGENCY,
      rowVersion: 1,
    });
    expect(mine.headers['cache-control']).toBe('no-store');

    for (const person of [who.client, who.consultant, who.rival]) {
      const cost = await call(person, 'GET', `${RISKS}/${id}/cost`);
      const write = await setCost(person, id);
      const overwrite = await setCost(person, id, 1);
      expect([cost.statusCode, write.statusCode, overwrite.statusCode]).toEqual([404, 404, 404]);
      for (const url of [RISKS, `${RISKS}/${id}`, '/api/v1/me/notifications']) {
        const response = await call(person, 'GET', url);
        expect(response.body).not.toContain(String(COST));
        expect(response.body).not.toContain(String(CONTINGENCY));
      }
    }
  });

  it('keeps the cost in its own table and out of every log', async () => {
    const { rows: tables } = await run(
      `select format('%I.%I', schemaname, tablename) as name from pg_tables
        where schemaname not in ('pg_catalog', 'information_schema')`,
    );
    const holding: string[] = [];
    for (const { name } of tables as { name: string }[]) {
      const { rows } = await run(
        `select 1 from ${name} t where t::text like '%' || $1 || '%'
            or t::text like '%' || $2 || '%' limit 1`,
        [String(COST), String(CONTINGENCY)],
      );
      if (rows.length > 0) holding.push(name);
    }
    expect(holding).toEqual(['public.risk_cost']);
    expect(logLines.join('\n')).not.toContain(String(COST));

    for (const person of [who.client, who.consultant, who.rival]) {
      const seen = await database.withScope(
        { tenantId: TENANT, projectId: PROJECT, partyOrgId: person.organisationId },
        (tx) => tx.execute('select * from risk_cost'),
      );
      expect(seen.rows).toEqual([]);
    }
  });

  it('asks a second writer to have seen the cost', async () => {
    expect((await setCost(who.contractor, id)).statusCode).toBe(409);
    expect((await setCost(who.contractor, id, 7)).statusCode).toBe(409);
    expect((await setCost(who.contractor, id, 1)).statusCode).toBe(204);
  });

  it('is no longer read once the share is taken away', async () => {
    await share(who.contractor, id, who.consultant);
    expect((await call(who.client, 'GET', `${RISKS}/${id}`)).statusCode).toBe(404);
    expect(await titles(who.client)).not.toContain('Late steel');
    expect((await read(who.consultant, id)).title).toBe('Late steel');
  });

  it('cannot be shared with a company that is not on the project', async () => {
    const response = await call(who.contractor, 'PUT', `${RISKS}/${id}/shares`, {
      body: { organisationIds: [randomUUID()] },
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'RISK_SHARE_COMPANY_INVALID' });
  });
});

describe('changing and closing a risk', () => {
  it('needs the version seen, and the role that closes', async () => {
    const risk = await create(who.client, 'Dewatering');
    const url = `${RISKS}/${risk.id}`;
    const stale = await call(who.client, 'PUT', url, {
      body: { ...RISK, title: 'Dewatering' },
      version: risk.rowVersion + 1,
    });
    expect(stale.statusCode, stale.body).toBe(409);
    const changed = await call(who.director, 'PUT', url, {
      body: { ...RISK, title: 'Dewatering', impact: 5, mitigation: 'Second pump' },
      version: risk.rowVersion,
    });
    expect(changed.json()).toMatchObject({ score: 20, mitigation: 'Second pump' });
    const { rowVersion } = changed.json<RiskDetail>();

    const notTheirs = await call(who.director, 'POST', `${url}/close`, {
      body: { note: 'Done' },
      version: rowVersion,
    });
    expect(notTheirs.statusCode, notTheirs.body).toBe(403);
    const closed = await call(who.client, 'POST', `${url}/close`, {
      body: { note: 'Water table fell' },
      version: rowVersion,
    });
    expect(closed.statusCode, closed.body).toBe(200);
    const shut = closed.json<RiskDetail>();
    expect(shut).toMatchObject({ status: 'closed', closeNote: 'Water table fell' });

    const edit = await call(who.client, 'PUT', url, {
      body: { ...RISK, title: 'Dewatering' },
      version: shut.rowVersion,
    });
    const cost = await setCost(who.client, risk.id);
    const again = await call(who.client, 'POST', `${url}/close`, {
      body: { note: 'Again' },
      version: shut.rowVersion,
    });
    expect(edit.json()).toMatchObject({ code: 'RISK_CLOSED' });
    expect(cost.json()).toMatchObject({ code: 'RISK_CLOSED' });
    expect(again.json()).toMatchObject({ code: 'RISK_STATE_UNCHANGED' });

    const reopened = await call(who.client, 'POST', `${url}/reopen`, {
      version: shut.rowVersion,
    });
    expect(reopened.json()).toMatchObject({ status: 'open', closedOn: null, closeNote: null });
  });
});

describe('closing', () => {
  it('is open to each company that keeps a register, for its own risks', async () => {
    for (const name of COMPANIES) {
      const risk = await create(who[name], `To close, ${name}`);
      const closed = await call(who[name], 'POST', `${RISKS}/${risk.id}/close`, {
        body: { note: 'No longer expected' },
        version: risk.rowVersion,
      });
      expect(closed.statusCode, `${name}: ${closed.body}`).toBe(200);
    }
  });
});
