/**
 * Bonds and insurance as signed-in people use them: the contracting parties record and keep them,
 * every party of the contract sees what exists and until when, only the money side sees an amount,
 * and a warning is sent before expiry. Real application, sessions, tables and row-level security;
 * only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { BondDetail, BondList, PolicyDetail, PolicyList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expiryRun, listExpiringAs } from '../src/modules/securities/securities.expiry.job.js';
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import type { Database } from '../src/platform/database/database.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { recordingLogger } from './events/support.js';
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
const BONDS = `${BASE}/bonds`;
const POLICIES = `${BASE}/insurance-policies`;
/** Digits that occur nowhere else, so that a search of logs and tables can find them. */
const VALUE = 987_654_321_377;
const PREMIUM = 123_456_789_533;
const BOND_NUMBER = 'GUAR-77130-QX';
const POLICY_NUMBER = 'POL-55820-ZK';

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
let fixture: Fixture;
let app: StartedAuthApp;
let database: Database;

type Who =
  | 'finance'
  | 'contractorFinance'
  | 'commercial'
  | 'manager'
  | 'consultant'
  | 'rival'
  | 'rivalFinance';
const who = {} as Record<Who, Person>;
const browsers = new Map<Person, Browser>();
const logLines: string[] = [];
let contractId: string;
let rivalContractId: string;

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

const status = async (...args: Parameters<typeof call>) => (await call(...args)).statusCode;

async function json<T>(person: Person, url: string): Promise<T> {
  const response = await call(person, 'GET', url);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<T>();
}

/** A date this many days from today in the UAE, whose day starts four hours before the UTC one. */
const daysOn = (days: number): string => addDays(dubaiDateOf(new Date()), days);

const bondBody = (contract: string, expiresIn = 30) => ({
  contractId: contract,
  kind: 'performance',
  issuerName: 'Harbour Bank',
  issuedOn: daysOn(-100),
  expiresOn: daysOn(expiresIn),
});

const policyBody = (contract: string) => ({
  contractId: contract,
  class: 'contractors_all_risks',
  insurerName: 'Gulf Mutual',
  insuredParties: 'Employer and contractor',
  startsOn: daysOn(-100),
  expiresOn: daysOn(200),
});

const bondValue = { currency: 'AED', valueMinor: VALUE, bondNumber: BOND_NUMBER };
const policyValue = {
  currency: 'AED',
  policyNumber: POLICY_NUMBER,
  limitMinor: VALUE,
  deductibleMinor: 500,
  premiumMinor: PREMIUM,
};

async function record<T>(person: Person, url: string, body: object): Promise<T> {
  const response = await call(person, 'POST', url, { body });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<T>();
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

async function mainContract(contractor: Person, reference: string) {
  const response = await call(who.finance, 'POST', `${BASE}/contracts`, {
    body: {
      kind: 'main',
      reference,
      parties: [
        { participantId: who.finance.participantId, role: 'employer' },
        { participantId: contractor.participantId, role: 'contractor' },
        { participantId: who.consultant.participantId, role: 'engineer' },
      ],
    },
  });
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
  who.contractorFinance = await people.seat(PROJECT);
  who.consultant = await people.seat(PROJECT);
  who.rivalFinance = await people.seat(PROJECT);
  await company(who.finance, 'developer', 'developer_finance', 'Cedar Developments');
  await company(who.contractorFinance, 'main_contractor', 'finance_manager', 'Ironbark');
  await company(who.consultant, 'lead_consultant', 'consultant_quantity_surveyor', 'Keystone');
  await company(who.rivalFinance, 'enabling_contractor', 'finance_manager', 'Rival');
  who.commercial = await people.colleague(PROJECT, who.contractorFinance, 'commercial_manager');
  await setRole(who.commercial, 'commercial_manager');
  who.manager = await people.colleague(PROJECT, who.contractorFinance, 'project_manager');
  await setRole(who.manager, 'project_manager');
  who.rival = await people.colleague(PROJECT, who.rivalFinance, 'project_manager');
  await setRole(who.rival, 'project_manager');

  database = fixture.createAppDatabase(6);
  app = await startAuthApp(
    { LOG_LEVEL: 'trace' },
    { write: (line) => logLines.push(line) },
    database,
  );
  contractId = await mainContract(who.contractorFinance, 'ORD-1');
  rivalContractId = await mainContract(who.rivalFinance, 'ORD-2');
}, 240_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

let bondId: string;
let policyId: string;

describe('recording', () => {
  it('is done by the people of the contractor whose role keeps that kind of record', async () => {
    const made = await record<BondDetail>(who.contractorFinance, BONDS, bondBody(contractId));
    bondId = made.id;
    expect(made).toMatchObject({
      contractReference: 'ORD-1',
      status: 'active',
      daysLeft: 30,
      short: false,
      canEdit: true,
      canEnd: true,
      showsValue: true,
    });
    const policy = await record<PolicyDetail>(who.commercial, POLICIES, policyBody(contractId));
    policyId = policy.id;
    expect(policy).toMatchObject({ daysLeft: 200, canEdit: true, showsValue: true });
    expect(
      await status(who.contractorFinance, 'PUT', `${BONDS}/${bondId}/value`, { body: bondValue }),
    ).toBe(204);
    expect(
      await status(who.commercial, 'PUT', `${POLICIES}/${policyId}/value`, { body: policyValue }),
    ).toBe(204);
  });

  it('is refused to another role, to the consultant and to a company off the contract', async () => {
    const bond = (person: Person) => status(person, 'POST', BONDS, { body: bondBody(contractId) });
    const policy = (person: Person) =>
      status(person, 'POST', POLICIES, { body: policyBody(contractId) });

    // The commercial manager keeps policies and no bonds, and the finance manager the reverse.
    expect(await bond(who.commercial)).toBe(403);
    expect(await policy(who.contractorFinance)).toBe(403);
    expect(await bond(who.consultant)).toBe(403);
    expect(await policy(who.consultant)).toBe(403);
    expect(await bond(who.finance)).toBe(403);
    // The right role in a company that is no party of this contract.
    expect(await bond(who.rivalFinance)).toBe(404);
    expect(await policy(who.rival)).toBe(403);
  });

  it('takes no amount in a name that every party reads', async () => {
    const response = await call(who.contractorFinance, 'POST', BONDS, {
      body: { ...bondBody(contractId), issuerName: 'Bank guarantee AED 250,000' },
    });
    expect(response.statusCode).toBe(422);
    expect(response.body).not.toContain('250,000');
  });
});

describe('what each party sees', () => {
  it('gives every party of the contract the record and its expiry', async () => {
    for (const person of [who.manager, who.consultant, who.contractorFinance]) {
      const bonds = await json<BondList>(person, BONDS);
      expect(bonds.items.map((item) => [item.id, item.expiresOn])).toEqual([[bondId, daysOn(30)]]);
      const text = JSON.stringify(bonds);
      for (const hidden of [String(VALUE), BOND_NUMBER]) expect(text).not.toContain(hidden);
    }
    const consultant = await json<BondDetail>(who.consultant, `${BONDS}/${bondId}`);
    expect(consultant).toMatchObject({ canEdit: false, canEnd: false, showsValue: false });
    const policies = await json<PolicyList>(who.consultant, POLICIES);
    expect(policies.items.map((item) => item.id)).toEqual([policyId]);
    expect(policies.contractChoices).toEqual([]);
    expect(JSON.stringify(policies)).not.toContain(POLICY_NUMBER);
  });

  it('answers a company off the contract as if there were nothing', async () => {
    for (const person of [who.rivalFinance, who.rival]) {
      expect((await json<BondList>(person, BONDS)).items).toEqual([]);
    }
    for (const url of [`${BONDS}/${bondId}`, `${BONDS}/${bondId}/value`]) {
      expect(await status(who.rivalFinance, 'GET', url)).toBe(404);
    }
    expect(await status(who.rival, 'GET', `${POLICIES}/${policyId}`)).toBe(404);
    expect(
      await status(who.rivalFinance, 'PUT', `${BONDS}/${bondId}/value`, { body: bondValue }),
    ).toBe(404);
  });

  it('refuses the register to a role that holds no right to it', async () => {
    expect(await status(who.finance, 'GET', BONDS)).toBe(403);
    expect(await status(who.finance, 'GET', POLICIES)).toBe(403);
    // The commercial manager keeps policies and sees no bond.
    expect(await status(who.commercial, 'GET', BONDS)).toBe(403);
  });

  it('shows an amount to the money side only, and audits each reading', async () => {
    for (const person of [who.contractorFinance, who.manager]) {
      const response = await call(person, 'GET', `${BONDS}/${bondId}/value`);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ ...bondValue, rowVersion: 1 });
    }
    expect(await json(who.commercial, `${POLICIES}/${policyId}/value`)).toEqual({
      ...policyValue,
      rowVersion: 1,
    });
    for (const url of [`${BONDS}/${bondId}/value`, `${POLICIES}/${policyId}/value`]) {
      const refused = await call(who.consultant, 'GET', url);
      expect(refused.statusCode).toBe(403);
      expect(refused.body).not.toContain(String(VALUE));
    }
    expect(
      await status(who.consultant, 'PUT', `${BONDS}/${bondId}/value`, {
        body: bondValue,
        version: 1,
      }),
    ).toBe(403);
    const { rows } = await run(
      `select count(*)::int as reads from audit_event where action = 'bond.value_read'`,
    );
    expect(rows[0]).toEqual({ reads: 2 });
  });

  it('changes an amount only from the version that was read', async () => {
    const put = (version?: number) =>
      status(who.contractorFinance, 'PUT', `${BONDS}/${bondId}/value`, {
        body: bondValue,
        ...(version === undefined ? {} : { version }),
      });

    expect(await put()).toBe(409);
    expect(await put(7)).toBe(409);
    expect(await put(1)).toBe(204);
  });

  it('keeps the amounts out of the database from the consultant, whatever the code asks', async () => {
    const scope = {
      tenantId: TENANT,
      projectId: PROJECT,
      partyOrgId: who.consultant.organisationId,
      participantId: who.consultant.participantId,
    };
    const seen = await database.withScope(scope, async (tx) => ({
      bonds: (await tx.execute('select id from bond')).rows.length,
      values: (await tx.execute('select bond_id from bond_value')).rows.length,
      premiums: (await tx.execute('select policy_id from insurance_value')).rows.length,
    }));
    expect(seen).toEqual({ bonds: 1, values: 0, premiums: 0 });
    await expect(
      database.withScope(scope, (tx) => tx.execute(`update bond set status = 'released'`)),
    ).resolves.toMatchObject({ rowCount: 0 });
  });
});

describe('keeping the record', () => {
  it('moves an expiry only later, keeps the history and refuses a stale version', async () => {
    const url = `${BONDS}/${bondId}/extensions`;
    const extend = (expiresOn: string, version: number, person = who.contractorFinance) =>
      call(person, 'POST', url, { body: { expiresOn, reason: 'Works go on' }, version });

    expect((await extend(daysOn(30), 1)).statusCode).toBe(422);
    expect((await extend(daysOn(60), 9)).statusCode).toBe(409);
    expect((await extend(daysOn(60), 1, who.consultant)).statusCode).toBe(403);
    const response = await extend(daysOn(45), 1);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<BondDetail>()).toMatchObject({
      expiresOn: daysOn(45),
      rowVersion: 2,
      extensions: [{ expiresOn: daysOn(45), previousExpiresOn: daysOn(30), reason: 'Works go on' }],
    });
  });

  it('ends a record once, and changes nothing after', async () => {
    const other = await record<BondDetail>(who.contractorFinance, BONDS, bondBody(contractId, 300));
    const end = (version: number) =>
      call(who.contractorFinance, 'POST', `${BONDS}/${other.id}/end`, {
        body: { status: 'released', reason: 'Replaced' },
        version,
      });

    const ended = await end(1);
    expect(ended.statusCode, ended.body).toBe(200);
    expect(ended.json<BondDetail>()).toMatchObject({
      status: 'released',
      endReason: 'Replaced',
      canEdit: false,
      canEnd: false,
    });
    expect((await end(2)).statusCode).toBe(422);
    expect(
      await status(who.contractorFinance, 'PUT', `${BONDS}/${other.id}/value`, { body: bondValue }),
    ).toBe(422);
  });

  it('marks a record that ends before the day it is needed', async () => {
    const short = await record<BondDetail>(who.contractorFinance, BONDS, {
      ...bondBody(rivalContractId, 40),
      contractId,
      requiredUntil: daysOn(400),
    });
    expect(short.short).toBe(true);
  });
});

/** The warning job as the worker runs it, on a day this many days from today. */
async function warnOn(days: number, listing = listExpiringAs(fixture.timerPool)) {
  const logger = recordingLogger();
  const summary = await expiryRun({
    logger,
    database,
    outbox: new Outbox(),
    clock: { now: () => new Date(Date.now() + days * 86_400_000) },
    listExpiring: listing,
    batch: 1,
  })({ signal: new AbortController().signal, state: {} as never });
  expect(summary['failed'], logger.lines.join('\n')).toBe(0);
  return { examined: summary['examined'], sent: summary['sent'] };
}

describe('the warning before expiry', () => {
  it('is written once for each threshold, and again daily at the end', async () => {
    // The bond expires in 45 days and another in 40; the released one is not warned of.
    expect(await warnOn(0)).toEqual({ examined: 2, sent: 2 });
    // What was sent is not even looked at again.
    expect(await warnOn(0)).toEqual({ examined: 0, sent: 0 });
    // Nor written twice by a run that was listed before another wrote it.
    const listing = listExpiringAs(fixture.timerPool);
    const stale: typeof listing = async (...args) =>
      (await listing(...args)).map((security) => ({ ...security, sent: [] }));
    expect(await warnOn(0, stale)).toEqual({ examined: 2, sent: 0 });
    for (const day of [15, 31, 32]) expect(await warnOn(day)).toEqual({ examined: 2, sent: 2 });
    const { rows } = await run(
      `select warning from expiry_notice where bond_id = $1 order by at, warning`,
      [bondId],
    );
    expect(rows.map((row: { warning: string }) => row.warning)).toEqual([
      'before_60',
      'before_30',
      'day_14',
      'day_13',
    ]);
  });

  it('shows on the record, to every party, and is published with ids only', async () => {
    for (const person of [who.contractorFinance, who.manager, who.consultant]) {
      const detail = await json<BondDetail>(person, `${BONDS}/${bondId}`);
      expect(detail.lastWarningOn).toBe(daysOn(32));
    }
    const { rows } = await run(
      `select payload from outbox_event
        where event_type = 'security.expiry_due.v1' and payload->>'security_id' = $1 limit 1`,
      [bondId],
    );
    expect((rows[0] as { payload: object }).payload).toEqual({
      security_type: 'bond',
      security_id: bondId,
      contract_id: contractId,
    });
  });
});

describe('the amounts', () => {
  it('reach no log line, no audit entry and no event', async () => {
    const { rows } = await run(
      `select (select coalesce(string_agg(row_to_json(a)::text, ''), '') from audit_event a)
           || (select coalesce(string_agg(payload::text, ''), '') from outbox_event) as written`,
    );
    const everywhere = `${logLines.join('')}${(rows[0] as { written: string }).written}`;
    expect(logLines.length).toBeGreaterThan(0);
    for (const hidden of [String(VALUE), String(PREMIUM), BOND_NUMBER, POLICY_NUMBER]) {
      expect(everywhere).not.toContain(hidden);
    }
  });
});

describe('a contract with a company that has no login', () => {
  it('still warns of an expiry, acting as a party that can see the record', async () => {
    const bond = await record<BondDetail>(who.contractorFinance, BONDS, bondBody(contractId, 20));
    // A subcontractor on record, whose id sorts before every other party's.
    const organisationId = randomUUID();
    const participantId = '00000000-0000-4000-8000-000000000001';
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'No login', array['domestic_subcontractor'])`,
      [organisationId, TENANT],
    );
    await run(
      `insert into participants
         (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, $4, 'domestic_subcontractor', 'record_only', 'active')`,
      [participantId, TENANT, PROJECT, organisationId],
    );
    // A trigger takes a party only under the scope of the project.
    const admin = await fixture.adminPool.connect();
    try {
      await admin.query('begin');
      await admin.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
        [TENANT, PROJECT],
      );
      await admin.query(
        `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
         values ($1, $2, $3, $4, 'administrator')`,
        [TENANT, PROJECT, contractId, participantId],
      );
      await admin.query('commit');
    } finally {
      admin.release();
    }
    const listing = listExpiringAs(fixture.timerPool);
    const only: typeof listing = async (...args) =>
      (await listing(...args)).filter((security) => security.id === bond.id);

    // A page of one would end at the first record the filter drops.
    const logger = recordingLogger();
    const summary = await expiryRun({
      logger,
      database,
      outbox: new Outbox(),
      clock: { now: () => new Date() },
      listExpiring: only,
    })({ signal: new AbortController().signal, state: {} as never });

    expect([summary['examined'], summary['sent'], summary['failed']]).toEqual([1, 1, 0]);
  });
});
