/**
 * Subcontracts and back-charges as signed-in people use them: the main contractor that employs a
 * subcontract keeps its terms and charges, and for everybody else, another contractor's commercial
 * manager, the consultant and the client included, none of it exists (L-055). Real application,
 * sessions, tables and row-level security; only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type {
  BackChargeDetail,
  SubcontractCreated,
  SubcontractDetail,
  SubcontractList,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import type { Database } from '../src/platform/database/database.js';
import { sqlStateOf } from '../src/platform/database/pg-errors.js';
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
const SUBCONTRACTS = `${BASE}/subcontracts`;
const CHARGES = `${BASE}/back-charges`;
/** Digits that occur nowhere else, so that a search of logs and tables can find them. */
const AMOUNT = 876_543_210_987;
const AGREED = 765_432_109_877;

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
let fixture: Fixture;
let app: StartedAuthApp;
let database: Database;

type Who = 'finance' | 'commercial' | 'manager' | 'consultant' | 'rival';
const who = {} as Record<Who, Person>;
const SUBCONTRACTOR = randomUUID();
const browsers = new Map<Person, Browser>();
const logLines: string[] = [];
let mainContractId: string;
let subcontractId: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** As the superuser, under the scope the register's own triggers ask for. */
async function inProject(text: string, values: unknown[]) {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
      [TENANT, PROJECT],
    );
    await client.query(text, values);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

async function browserOf(person: Person): Promise<Browser> {
  const known = browsers.get(person);
  if (known !== undefined) return known;
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  browsers.set(person, browser);
  return browser;
}

interface Options {
  readonly body?: object;
  readonly version?: number;
  readonly key?: string;
}

async function call(
  person: Person,
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  options: Options = {},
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

const status = async (...args: Parameters<typeof call>) => (await call(...args)).statusCode;

async function json<T>(person: Person, url: string): Promise<T> {
  const response = await call(person, 'GET', url);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<T>();
}

async function refusal(...args: Parameters<typeof call>): Promise<[number, string | undefined]> {
  const response = await call(...args);
  return [response.statusCode, response.json<{ code?: string }>().code];
}

const daysOn = (days: number): string => addDays(dubaiDateOf(new Date()), days);

const terms = {
  pricing: 'lump_sum',
  scope: 'Facade and glazing',
  payWhenPaid: false,
  backChargeResponseDays: 14,
};
const charge = {
  cause: 'Broken kerbs at the loading bay',
  evidence: 'NCR-0007 and photographs of 3 May',
  costedBasis: '12 m replaced at the subcontract rate',
  amountMinor: AMOUNT,
  currency: 'AED',
};

async function raise(body: object = charge): Promise<SubcontractCreated> {
  const response = await call(
    who.commercial,
    'POST',
    `${SUBCONTRACTS}/${subcontractId}/back-charges`,
    {
      body,
    },
  );
  expect(response.statusCode, response.body).toBe(201);
  return response.json<SubcontractCreated>();
}

const chargeOf = (id: string) => json<BackChargeDetail>(who.commercial, `${CHARGES}/${id}`);

async function step(id: string, action: string, body: object, version: number) {
  const response = await call(who.commercial, 'POST', `${CHARGES}/${id}/${action}`, {
    body,
    version,
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<BackChargeDetail>();
}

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

async function contractOf(creator: Person, body: object): Promise<string> {
  const response = await call(creator, 'POST', `${BASE}/contracts`, { body });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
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
  who.finance = await people.seat(PROJECT);
  who.commercial = await people.seat(PROJECT);
  who.consultant = await people.seat(PROJECT);
  who.rival = await people.seat(PROJECT);
  await company(who.finance, 'developer', 'developer_finance', 'Cedar Developments');
  await company(who.commercial, 'main_contractor', 'commercial_manager', 'Ironbark');
  await company(who.consultant, 'lead_consultant', 'consultant_quantity_surveyor', 'Keystone');
  await company(who.rival, 'main_contractor', 'commercial_manager', 'Rival');
  who.manager = await people.colleague(PROJECT, who.commercial, 'project_manager');
  await setRole(who.manager, 'project_manager');
  const organisationId = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Glasswing', array['domestic_subcontractor'])`,
    [organisationId, TENANT],
  );
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $4, 'domestic_subcontractor', 'record_only', 'active')`,
    [SUBCONTRACTOR, TENANT, PROJECT, organisationId],
  );

  database = fixture.createAppDatabase(6);
  app = await startAuthApp(
    { LOG_LEVEL: 'trace' },
    { write: (line) => logLines.push(line) },
    database,
  );
  mainContractId = await contractOf(who.finance, {
    kind: 'main',
    reference: 'ORD-1',
    parties: [
      { participantId: who.finance.participantId, role: 'employer' },
      { participantId: who.commercial.participantId, role: 'contractor' },
      { participantId: who.consultant.participantId, role: 'engineer' },
    ],
  });
  subcontractId = await contractOf(who.commercial, {
    kind: 'subcontract',
    reference: 'SUB-1',
    parentContractId: mainContractId,
    parties: [
      { participantId: who.commercial.participantId, role: 'employer' },
      { participantId: SUBCONTRACTOR, role: 'contractor' },
    ],
  });
}, 240_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

/** A supply order: a contract the main contractor employs that is no subcontract. */
async function supplyOrder(): Promise<string> {
  const organisationId = randomUUID();
  const participantId = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Quarry', array['supplier'])`,
    [organisationId, TENANT],
  );
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $4, 'supplier', 'record_only', 'active')`,
    [participantId, TENANT, PROJECT, organisationId],
  );
  return contractOf(who.commercial, {
    kind: 'supply',
    reference: 'PO-1',
    parentContractId: mainContractId,
    parties: [
      { participantId: who.commercial.participantId, role: 'employer' },
      { participantId, role: 'contractor' },
    ],
  });
}

describe('terms', () => {
  it('are kept as versions, the newest first', async () => {
    const url = `${SUBCONTRACTS}/${subcontractId}/terms`;
    const key = randomUUID();
    const first = await call(who.commercial, 'POST', url, { body: terms, key });
    expect(first.statusCode, first.body).toBe(201);
    const replay = await call(who.commercial, 'POST', url, { body: terms, key });
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(first.json());
    expect(
      await status(who.commercial, 'POST', url, { body: { ...terms, scope: 'Glazing' } }),
    ).toBe(201);

    const detail = await json<SubcontractDetail>(
      who.commercial,
      `${SUBCONTRACTS}/${subcontractId}`,
    );
    expect(detail.terms.map((version) => version.scope)).toEqual(['Glazing', 'Facade and glazing']);
    expect(detail).toMatchObject({
      reference: 'SUB-1',
      subcontractorParticipantId: SUBCONTRACTOR,
      canSetTerms: true,
      canRaise: true,
    });
  });

  it('hang on a subcontract only', async () => {
    // The main contractor employs no contract of another kind here, so it does not see this one.
    expect(await status(who.commercial, 'GET', `${SUBCONTRACTS}/${mainContractId}`)).toBe(404);
    const url = `${SUBCONTRACTS}/${await supplyOrder()}`;
    const notOne = [422, 'NOT_A_SUBCONTRACT'];
    expect(await refusal(who.commercial, 'GET', url)).toEqual(notOne);
    expect(await refusal(who.commercial, 'POST', `${url}/terms`, { body: terms })).toEqual(notOne);
    expect(await refusal(who.commercial, 'POST', `${url}/back-charges`, { body: charge })).toEqual(
      notOne,
    );
  });
});

let chargeId: string;

describe('a back-charge', () => {
  it('is raised, corrected, notified and agreed', async () => {
    const made = await raise();
    chargeId = made.id;
    expect(made.ref).toMatch(/^BC-TWR-/);
    let current = await chargeOf(chargeId);
    expect(current).toMatchObject({
      status: 'raised',
      amountMinor: AMOUNT,
      canChange: true,
      canNotify: true,
      canAnswer: false,
      canWithdraw: true,
    });

    const changed = await call(who.commercial, 'PUT', `${CHARGES}/${chargeId}`, {
      body: { ...charge, cause: 'Broken kerbs and one bollard' },
      version: current.rowVersion,
    });
    expect(changed.statusCode, changed.body).toBe(200);
    current = changed.json<BackChargeDetail>();
    expect(changed.headers['cache-control']).toBe('no-store');

    current = await step(chargeId, 'notify', { notifiedOn: daysOn(-2) }, current.rowVersion);
    expect(current).toMatchObject({
      status: 'notified',
      responseDueOn: daysOn(12),
      canChange: false,
      canNotify: false,
      canAnswer: true,
    });

    current = await step(
      chargeId,
      'answer',
      { status: 'disputed', answeredOn: daysOn(-1), note: 'They say 8 m' },
      current.rowVersion,
    );
    current = await step(
      chargeId,
      'answer',
      { status: 'agreed', answeredOn: daysOn(0), note: 'Settled', agreedAmountMinor: AGREED },
      current.rowVersion,
    );
    expect(current).toMatchObject({
      status: 'agreed',
      agreedAmountMinor: AGREED,
      cause: 'Broken kerbs and one bollard',
      canAnswer: false,
      canWithdraw: false,
    });
  });

  it('runs no response clock where the terms give no window', async () => {
    const url = `${SUBCONTRACTS}/${subcontractId}/terms`;
    const { backChargeResponseDays, ...silent } = terms;
    expect(backChargeResponseDays).toBe(14);
    expect(await status(who.commercial, 'POST', url, { body: silent })).toBe(201);
    const { id } = await raise();
    const notified = await step(id, 'notify', { notifiedOn: daysOn(0) }, 1);
    expect(notified.responseDueOn).toBeNull();
    const withdrawn = await step(
      id,
      'withdraw',
      { reason: 'Made good by them' },
      notified.rowVersion,
    );
    expect(withdrawn).toMatchObject({ status: 'withdrawn', withdrawnReason: 'Made good by them' });
  });

  it('takes only the steps and dates that fit it', async () => {
    const { id } = await raise();
    const post = (action: string, body: object, version: number) =>
      refusal(who.commercial, 'POST', `${CHARGES}/${id}/${action}`, { body, version });
    const answer = { status: 'disputed', answeredOn: daysOn(0), note: 'No' };
    expect(await post('answer', answer, 1)).toEqual([422, 'BACK_CHARGE_STEP_NOT_ALLOWED']);
    expect(await post('notify', { notifiedOn: daysOn(1) }, 1)).toEqual([
      422,
      'BACK_CHARGE_DATE_INVALID',
    ]);
    await step(id, 'notify', { notifiedOn: daysOn(-3) }, 1);
    expect(await post('answer', { ...answer, answeredOn: daysOn(-4) }, 2)).toEqual([
      422,
      'BACK_CHARGE_DATE_INVALID',
    ]);
    expect(await post('answer', { ...answer, answeredOn: daysOn(1) }, 2)).toEqual([
      422,
      'BACK_CHARGE_DATE_INVALID',
    ]);
    expect(
      await post('answer', { ...answer, status: 'agreed', agreedAmountMinor: AMOUNT + 1 }, 2),
    ).toEqual([422, 'AGREED_ABOVE_CHARGED']);
    expect(
      await refusal(who.commercial, 'PUT', `${CHARGES}/${id}`, { body: charge, version: 2 }),
    ).toEqual([422, 'BACK_CHARGE_STEP_NOT_ALLOWED']);
  });

  it('is changed only by whoever read its latest version', async () => {
    const { id } = await raise();
    const stale = [409, 'STALE_VERSION'];
    const url = `${CHARGES}/${id}`;
    expect(await refusal(who.commercial, 'PUT', url, { body: charge, version: 7 })).toEqual(stale);
    for (const [action, body] of [
      ['notify', { notifiedOn: daysOn(0) }],
      ['answer', { status: 'disputed', answeredOn: daysOn(0), note: 'No' }],
      ['withdraw', { reason: 'Mistake' }],
    ] as const) {
      expect(
        await refusal(who.commercial, 'POST', `${url}/${action}`, { body, version: 7 }),
        action,
      ).toEqual(stale);
      expect(await status(who.commercial, 'POST', `${url}/${action}`, { body }), action).toBe(428);
    }
    expect(await status(who.commercial, 'PUT', url, { body: charge })).toBe(428);
  });

  it('is listed on its subcontract, the open ones counted', async () => {
    const detail = await json<SubcontractDetail>(
      who.commercial,
      `${SUBCONTRACTS}/${subcontractId}`,
    );
    expect(detail.backCharges).toHaveLength(4);
    const open = detail.backCharges.filter((c) => !['agreed', 'withdrawn'].includes(c.status));
    const list = await json<SubcontractList>(who.commercial, SUBCONTRACTS);
    expect(list.items).toEqual([
      expect.objectContaining({ reference: 'SUB-1', hasTerms: true, openBackCharges: open.length }),
    ]);
  });
});

/** Every route, as somebody other than the employer would call it. */
const everyAct = (): readonly (readonly ['GET' | 'POST' | 'PUT', string, Options])[] => {
  const subcontract = `${SUBCONTRACTS}/${subcontractId}`;
  const one = `${CHARGES}/${chargeId}`;
  return [
    ['GET', subcontract, {}],
    ['POST', `${subcontract}/terms`, { body: terms }],
    ['POST', `${subcontract}/back-charges`, { body: charge }],
    ['GET', one, {}],
    ['PUT', one, { body: charge, version: 1 }],
    ['POST', `${one}/notify`, { body: { notifiedOn: daysOn(0) }, version: 1 }],
    [
      'POST',
      `${one}/answer`,
      { body: { status: 'disputed', answeredOn: daysOn(0), note: 'No' }, version: 1 },
    ],
    ['POST', `${one}/withdraw`, { body: { reason: 'No' }, version: 1 }],
  ];
};

describe('everybody but the employer', () => {
  it('finds nothing, even with every permission of a commercial manager', async () => {
    expect((await json<SubcontractList>(who.rival, SUBCONTRACTS)).items).toEqual([]);
    for (const [method, url, options] of everyAct()) {
      expect(await status(who.rival, method, url, options), `${method} ${url}`).toBe(404);
    }
  });

  it('is shown nothing as the consultant or the client', async () => {
    for (const person of [who.consultant, who.finance]) {
      for (const [method, url, options] of [['GET', SUBCONTRACTS, {}] as const, ...everyAct()]) {
        const response = await call(person, method, url, options);
        expect([403, 404], `${method} ${url}`).toContain(response.statusCode);
        expect(response.body).not.toContain(String(AMOUNT));
        expect(response.body).not.toContain(String(AGREED));
      }
    }
  });

  it('includes a colleague who only views: reads, and no act', async () => {
    for (const [method, url, options] of everyAct()) {
      const expected = method === 'GET' ? 200 : 403;
      expect(await status(who.manager, method, url, options), `${method} ${url}`).toBe(expected);
    }
    const detail = await json<SubcontractDetail>(who.manager, `${SUBCONTRACTS}/${subcontractId}`);
    expect(detail).toMatchObject({ canSetTerms: false, canRaise: false });
    expect(await json<BackChargeDetail>(who.manager, `${CHARGES}/${chargeId}`)).toMatchObject({
      canChange: false,
      canAnswer: false,
    });
  });
});

describe('the database', () => {
  const as = (person: Person, text: ReturnType<typeof sql>) =>
    database.withScope(
      { tenantId: TENANT, projectId: PROJECT, participantId: person.participantId },
      (tx) => tx.execute(text),
    );
  const refused = async (work: Promise<unknown>) => {
    const error = await work.then(
      () => undefined,
      (e: unknown) => e,
    );
    return sqlStateOf(error);
  };

  it('shows the rows to the employer and to nobody else', async () => {
    for (const table of ['back_charge', 'subcontract_term']) {
      const count = sql.raw(`select count(*)::int as n from ${table}`);
      expect((await as(who.commercial, count)).rows[0]?.['n'], table).toBeGreaterThan(0);
      for (const other of [who.finance, who.consultant, who.rival]) {
        expect((await as(other, count)).rows[0]?.['n'], table).toBe(0);
      }
    }
  });

  it('keeps them from a party of the subcontract that is not on its money', async () => {
    // Written past the register, which names no consultant on a subcontract today.
    const party = [TENANT, subcontractId, who.consultant.participantId];
    await inProject(
      `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
       values ($1, $4, $2, $3, 'engineer')`,
      [...party, PROJECT],
    );
    try {
      for (const table of ['back_charge', 'subcontract_term']) {
        const count = sql.raw(`select count(*)::int as n from ${table}`);
        expect((await as(who.consultant, count)).rows[0]?.['n'], table).toBe(0);
      }
    } finally {
      await inProject(
        `delete from contract_party where tenant_id = $1 and contract_id = $2 and participant_id = $3`,
        party,
      );
    }
  });

  it('lets nobody else write them', async () => {
    const insert = (person: Person) =>
      as(
        person,
        sql`insert into subcontract_term (id, tenant_id, project_id, contract_id, created_by, version, pricing, scope, pay_when_paid)
            values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${subcontractId}, ${person.userId}, 99, 'lump_sum', 'x', false)`,
      );
    expect(await refused(insert(who.rival))).toBe('42501');
    expect((await as(who.rival, sql`update back_charge set updated_at = now()`)).rowCount).toBe(0);
  });

  it('refuses terms and charges on another kind of contract', async () => {
    // Written past the application, which asks for the kind first.
    const onMain = run(
      `insert into subcontract_term (id, tenant_id, project_id, contract_id, created_by, version, pricing, scope, pay_when_paid)
       values ($1, $2, $3, $4, $5, 1, 'lump_sum', 'x', false)`,
      [randomUUID(), TENANT, PROJECT, mainContractId, who.commercial.userId],
    );
    await expect(onMain).rejects.toMatchObject({ constraint: 'subcontract_kind' });
  });

  it('starts every charge as raised', async () => {
    const insert = run(
      `insert into back_charge (id, tenant_id, project_id, contract_id, created_by, ref, status,
         cause, evidence, costed_basis, amount_minor, currency, notified_on)
       values ($1, $2, $3, $4, $5, 'BC-X', 'notified', 'x', 'x', 'x', 1, 'AED', current_date)`,
      [randomUUID(), TENANT, PROJECT, subcontractId, who.commercial.userId],
    );
    await expect(insert).rejects.toMatchObject({ constraint: 'back_charge_step' });
  });

  it('freezes the amount and the notice, and takes no step backwards', async () => {
    const { id } = await raise();
    const write = (set: string) => run(`update back_charge set ${set} where id = $1`, [id]);
    await write(`status = 'notified', notified_on = current_date`);
    await expect(write('amount_minor = 1')).rejects.toMatchObject({
      constraint: 'back_charge_frozen',
    });
    await expect(write('notified_on = current_date - 9')).rejects.toMatchObject({
      constraint: 'back_charge_frozen',
    });
    await expect(write(`status = 'raised'`)).rejects.toMatchObject({
      constraint: 'back_charge_step',
    });
    await write(`status = 'withdrawn', withdrawn_reason = 'x'`);
    await expect(write(`answer_note = 'late'`)).rejects.toMatchObject({
      constraint: 'back_charge_step',
    });
  });
});

describe('the trail', () => {
  it('holds no amount and no text, in the audit or the logs', async () => {
    const audit = await run(
      `select row_to_json(audit_event)::text as line from audit_event
        where record_type in ('back_charge', 'subcontract_term')`,
    );
    expect(audit.rows.length).toBeGreaterThan(0);
    const replies = await run(
      `select row_to_json(idempotency_key)::text as line from idempotency_key`,
    );
    const written = [audit, replies].flatMap((found) =>
      (found.rows as { line: string }[]).map((row) => row.line),
    );
    for (const line of [...written, ...logLines]) {
      expect(line).not.toContain(String(AMOUNT));
      expect(line).not.toContain(String(AGREED));
      expect(line).not.toContain('loading bay');
    }
  });

  it('is closed to a suspended main contractor, which still reads', async () => {
    await run(`update participants set status = 'suspended' where id = $1`, [
      who.commercial.participantId,
    ]);
    const url = `${SUBCONTRACTS}/${subcontractId}/back-charges`;
    expect([403, 404]).toContain(await status(who.commercial, 'POST', url, { body: charge }));
    expect(await status(who.commercial, 'GET', `${CHARGES}/${chargeId}`)).toBe(200);
    // Beneath the application too: the write policies ask for an active employer.
    const write = (text: ReturnType<typeof sql>) =>
      database.withScope(
        { tenantId: TENANT, projectId: PROJECT, participantId: who.commercial.participantId },
        (tx) => tx.execute(text),
      );
    const insert = write(
      sql`insert into subcontract_term (id, tenant_id, project_id, contract_id, created_by, version, pricing, scope, pay_when_paid)
          values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${subcontractId}, ${who.commercial.userId}, 99, 'lump_sum', 'x', false)`,
    );
    expect(sqlStateOf(await insert.catch((error: unknown) => error))).toBe('42501');
    expect((await write(sql`update back_charge set updated_at = now()`)).rowCount).toBe(0);
  });
});
