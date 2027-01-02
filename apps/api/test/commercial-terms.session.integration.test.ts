/**
 * Contract terms, notices and events as signed-in people use them: every party of a contract reads
 * what was agreed and served, only the money side reads a rate or an amount, and nobody reads
 * another contract. Real application, sessions, tables and row-level security; only the identity
 * provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type {
  ContractEventList,
  MobilisationItem,
  MobilisationList,
  MoneyTermList,
  NoticeDetail,
  NoticeList,
  TermList,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashState } from '../src/platform/audit/canonical-json.js';
import { addDays, civilDate, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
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
/** Digits that occur nowhere else, so that a search of logs and tables can find them. */
const AMOUNT = 987_654_321_377;
const RATE = 7_391;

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
  | 'director'
  | 'certifier'
  | 'rival'
  | 'outsideCertifier'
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
  method: 'GET' | 'POST' | 'PATCH',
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
  await company(who.rivalFinance, 'enabling_contractor', 'commercial_manager', 'Rival');
  who.director = await people.colleague(PROJECT, who.finance, 'project_director');
  await setRole(who.director, 'project_director');
  who.certifier = await people.colleague(PROJECT, who.consultant, 'certifier');
  await setRole(who.certifier, 'certifier');
  // A consultant on the project who is on no contract.
  who.outsideCertifier = await people.seat(PROJECT);
  await company(who.outsideCertifier, 'lead_consultant', 'certifier', 'Outside');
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

const terms = (contract: string) => `${BASE}/contracts/${contract}/terms`;
const moneyTerms = (contract: string) => `${BASE}/contracts/${contract}/money-terms`;
const events = (contract: string) => `${BASE}/contracts/${contract}/events`;
const NOTICES = `${BASE}/contract-notices`;

const period = (days: number, effectiveFrom: string, key = 'notice_reply_period_days') => ({
  key,
  days,
  effectiveFrom,
  clause: '20.1',
});

const noticeBody = (overrides: object = {}) => ({
  contractId,
  kind: 'claim',
  subject: 'Late access to the basement',
  clause: '20.1',
  servedOn: daysOn(-2),
  servedTo: [who.finance.participantId, who.consultant.participantId],
  ...overrides,
});

const close = (person: Person, notice: NoticeDetail, status_: string, on = daysOn(0)) =>
  call(person, 'POST', `${NOTICES}/${notice.id}/close`, {
    body: { status: status_, on },
    version: notice.rowVersion,
  });

const noticeOf = (person: Person, id: string) => json<NoticeDetail>(person, `${NOTICES}/${id}`);

describe('the terms of a contract', () => {
  it('are stated by the contracting parties, and read by every party of the contract', async () => {
    const body = period(28, daysOn(-100));
    await record(who.finance, terms(contractId), body);
    await record(who.commercial, terms(contractId), period(14, daysOn(-10)));

    for (const reader of [who.finance, who.commercial, who.consultant]) {
      const list = await json<TermList>(reader, terms(contractId));
      expect(list.items.map((term) => [term.days, term.inForce])).toEqual([
        [14, true],
        [28, false],
      ]);
    }
    const consultant = await json<TermList>(who.consultant, terms(contractId));
    expect([consultant.canAdd, consultant.showsMoney]).toEqual([false, false]);
    expect(await status(who.consultant, 'POST', terms(contractId), { body })).toBe(403);
    // Another contract of the same project does not exist for a company outside it.
    for (const outsider of [who.rival, who.rivalFinance]) {
      expect(await status(outsider, 'GET', terms(contractId))).toBe(404);
      expect(await status(outsider, 'POST', terms(contractId), { body })).toBe(404);
    }
  });

  it('answer a rate or an amount to the money side only, and audit each reading', async () => {
    const rate = {
      key: 'retention_rate',
      basisPoints: RATE,
      effectiveFrom: daysOn(-100),
      clause: '14.3',
    };
    const damages = {
      key: 'delay_damages_per_day',
      amountMinor: AMOUNT,
      currency: 'AED',
      effectiveFrom: daysOn(-100),
      clause: '8.8',
    };
    const first = await call(who.finance, 'POST', moneyTerms(contractId), { body: rate });
    expect([first.statusCode, first.body]).toEqual([204, '']);
    expect(await status(who.commercial, 'POST', moneyTerms(contractId), { body: damages })).toBe(
      204,
    );

    for (const reader of [who.finance, who.commercial, who.manager]) {
      const answer = await call(reader, 'GET', moneyTerms(contractId));
      expect(answer.headers['cache-control']).toBe('no-store');
      const values = answer.json<MoneyTermList>().items.map((t) => t.basisPoints ?? t.amountMinor);
      expect(values.sort()).toEqual([AMOUNT, RATE].sort());
    }
    for (const [reader, expected] of [
      [who.consultant, 403],
      [who.contractorFinance, 403],
      [who.certifier, 403],
      [who.rival, 404],
      [who.rivalFinance, 404],
    ] as const) {
      const answer = await call(reader, 'GET', moneyTerms(contractId));
      expect([reader.userId, answer.statusCode]).toEqual([reader.userId, expected]);
      expect(answer.body).not.toContain(String(AMOUNT));
      expect(await status(reader, 'POST', moneyTerms(contractId), { body: rate })).toBe(expected);
    }

    const audit = await run(`select * from audit_event where action like 'contract_money_term.%'`);
    const actions = audit.rows.map((row: { action: string }) => row.action).sort();
    expect(actions.filter((action) => action.endsWith('.read'))).toHaveLength(3);
    expect(actions.filter((action) => action.endsWith('.created'))).toHaveLength(2);
    // Neither the audit nor the log holds the numbers, at the most detailed level there is.
    for (const secretNumber of [String(AMOUNT), String(RATE)]) {
      expect(JSON.stringify(audit.rows)).not.toContain(secretNumber);
      expect(logLines.join('')).not.toContain(secretNumber);
      const stored = await run(`select * from idempotency_key`);
      expect(JSON.stringify(stored.rows)).not.toContain(secretNumber);
    }
  });

  it('cannot be read or written past the service by a party off the money side', async () => {
    const asConsultant = {
      tenantId: TENANT,
      projectId: PROJECT,
      participantId: who.consultant.participantId,
    };
    const counts = await database.withScope(asConsultant, async (tx) => ({
      terms: (await tx.execute(sql`select 1 from contract_term`)).rows.length,
      money: (await tx.execute(sql`select 1 from contract_money_term`)).rows.length,
    }));
    expect(counts.terms).toBeGreaterThan(0);
    expect(counts.money).toBe(0);
    await expect(
      database.withScope(asConsultant, (tx) =>
        tx.execute(
          sql`insert into contract_term
                (id, tenant_id, project_id, contract_id, key, days, effective_from, clause,
                 entered_by_participant_id, created_by)
              values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${contractId},
                 'payment_period_days', 5, '2027-01-01', '1',
                 ${who.consultant.participantId}, ${who.consultant.userId})`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

describe('notices', () => {
  it('are served on other parties, counted with the period in force, and read by the contract', async () => {
    const servedOn = daysOn(-2);
    const first = await record<NoticeDetail>(
      who.commercial,
      NOTICES,
      noticeBody({ replyPeriod: 'notice_reply_period_days' }),
    );
    // 14 days were in force on the day served; the date is moved off a weekend, never earlier.
    const due = first.replyDueOn ?? '';
    expect(due >= addDays(civilDate(servedOn), 14)).toBe(true);
    expect(due <= addDays(civilDate(servedOn), 16)).toBe(true);
    expect([first.number, first.status, first.overdue]).toEqual([1, 'open', false]);
    expect(first.servedBy.name).toBe('Ironbark');
    expect(first.servedTo.map((company) => company.name).sort()).toEqual([
      'Cedar Developments',
      'Keystone',
    ]);
    const second = await record<NoticeDetail>(who.director, NOTICES, {
      ...noticeBody({ kind: 'payment' }),
      servedTo: [who.commercial.participantId],
    });
    expect([second.number, second.replyDueOn]).toEqual([2, null]);

    for (const reader of [who.director, who.commercial, who.certifier, who.consultant]) {
      const list = await json<NoticeList>(reader, NOTICES);
      expect(list.items.map((notice) => notice.number).sort()).toEqual([1, 2]);
    }
    for (const outsider of [who.outsideCertifier, who.rivalFinance]) {
      expect((await json<NoticeList>(outsider, NOTICES)).items).toEqual([]);
      expect(await status(outsider, 'GET', `${NOTICES}/${first.id}`)).toBe(404);
      expect(await status(outsider, 'POST', NOTICES, { body: noticeBody() })).toBe(404);
      expect((await close(outsider, first, 'replied')).statusCode).toBe(404);
    }
  });

  it('are refused to people whose role does not carry them', async () => {
    const body = noticeBody();
    // Developer finance and a contractor finance manager hold no permission for notices.
    for (const person of [who.finance, who.contractorFinance]) {
      expect(await status(person, 'GET', NOTICES)).toBe(403);
      expect(await status(person, 'POST', NOTICES, { body })).toBe(403);
      expect(await status(person, 'GET', events(contractId))).toBe(403);
    }
    // They read the notices, and serve none.
    for (const person of [who.consultant, who.manager]) {
      expect(await status(person, 'GET', NOTICES)).toBe(200);
      expect(await status(person, 'POST', NOTICES, { body })).toBe(403);
    }
  });

  it('name only other companies of the contract', async () => {
    for (const servedTo of [
      [who.commercial.participantId],
      [who.rivalFinance.participantId],
      [who.finance.participantId, randomUUID()],
    ]) {
      const answer = await call(who.commercial, 'POST', NOTICES, {
        body: noticeBody({ servedTo }),
      });
      expect([answer.statusCode, answer.json<{ code: string }>().code]).toEqual([
        422,
        'CONTRACT_NOTICE_RECIPIENT',
      ]);
    }
  });

  it('refuse a period the contract did not state by the day served', async () => {
    const answer = await call(who.commercial, 'POST', NOTICES, {
      body: noticeBody({ replyPeriod: 'payment_period_days' }),
    });
    expect([answer.statusCode, answer.json<{ code: string }>().code]).toEqual([
      422,
      'CONTRACT_NOTICE_TERM_MISSING',
    ]);
  });

  it('take the reply from a company served, and the withdrawal from the sender alone', async () => {
    const served = await record<NoticeDetail>(who.commercial, NOTICES, noticeBody());
    expect((await noticeOf(who.commercial, served.id)).canWithdraw).toBe(true);
    expect((await noticeOf(who.commercial, served.id)).canMarkReplied).toBe(false);
    expect((await close(who.commercial, served, 'replied')).statusCode).toBe(403);
    expect((await close(who.director, served, 'withdrawn')).statusCode).toBe(403);

    const early = await close(who.director, served, 'replied', daysOn(-3));
    expect(early.json<{ code: string }>().code).toBe('CONTRACT_NOTICE_CLOSED_BEFORE_SERVED');
    const stale = await close(who.director, { ...served, rowVersion: 9 }, 'replied');
    expect(stale.statusCode).toBe(409);

    const replied = await close(who.certifier, served, 'replied');
    expect(replied.statusCode, replied.body).toBe(200);
    expect(replied.json<NoticeDetail>().status).toBe('replied');
    const again = await close(who.commercial, replied.json<NoticeDetail>(), 'withdrawn');
    expect(again.json<{ code: string }>().code).toBe('CONTRACT_NOTICE_CLOSED');
  });

  it('are shown as overdue once the due date has passed, and say nothing about the claim', async () => {
    await record(
      who.finance,
      terms(contractId),
      period(1, daysOn(-400), 'claim_notice_period_days'),
    );
    const old = await record<NoticeDetail>(
      who.commercial,
      NOTICES,
      noticeBody({ servedOn: daysOn(-60), replyPeriod: 'claim_notice_period_days' }),
    );
    expect(old.overdue).toBe(true);
    expect(Object.keys(old).join()).not.toMatch(/barred/i);
  });
});

describe('events of a contract', () => {
  it('are recorded by a party, corrected by a new record, and unknown outside the contract', async () => {
    const event = (on: string) => ({ kind: 'commencement', on });
    await record(who.certifier, events(contractId), event(daysOn(-20)));
    await record(who.director, events(contractId), event(daysOn(-19)));

    const list = await json<ContractEventList>(who.commercial, events(contractId));
    expect(list.items.map((item) => [item.on, item.current])).toEqual([
      [daysOn(-19), true],
      [daysOn(-20), false],
    ]);
    for (const outsider of [who.outsideCertifier]) {
      expect(await status(outsider, 'GET', events(contractId))).toBe(404);
      expect(await status(outsider, 'POST', events(contractId), { body: event(daysOn(0)) })).toBe(
        404,
      );
    }
    // Their own contract is theirs to record, and shows nothing of the first.
    const own = await json<ContractEventList>(who.rivalFinance, events(rivalContractId));
    expect(own.items).toEqual([]);
  });
});

const checklist = (contract: string) => `${BASE}/contracts/${contract}/mobilisation`;
const facility = (dueOn: string, title = 'Site offices and welfare') => ({
  kind: 'site_offices',
  title,
  dueOn,
});
const patch = (
  person: Person,
  item: MobilisationItem,
  body: object,
  options: { readonly contract?: string; readonly version?: number } = {},
) =>
  call(person, 'PATCH', `${checklist(options.contract ?? contractId)}/${item.id}`, {
    body,
    version: options.version ?? item.rowVersion,
  });
const move = (item: MobilisationItem, change: Partial<MobilisationItem> = {}) => ({
  dueOn: item.dueOn,
  doneOn: item.doneOn,
  withdrawn: item.withdrawn,
  ...change,
});

describe('the mobilisation checklist of a contract', () => {
  let late: MobilisationItem;

  beforeAll(async () => {
    late = await record(who.commercial, checklist(contractId), facility(daysOn(-1)));
  });

  it('is read by the parties whose role carries it, and by nobody else', async () => {
    for (const person of [who.commercial, who.director]) {
      const list = await json<MobilisationList>(person, checklist(contractId));
      expect(list.items.map((item) => item.id)).toContain(late.id);
    }
    const director = await json<MobilisationList>(who.director, checklist(contractId));
    expect([director.canAdd, director.canEdit]).toEqual([false, false]);
    const keeper = await json<MobilisationList>(who.commercial, checklist(contractId));
    expect([keeper.canAdd, keeper.canEdit]).toEqual([true, true]);
    // A party of the contract without the permission, and a consultant on no contract.
    for (const person of [
      who.finance,
      who.contractorFinance,
      who.manager,
      who.consultant,
      who.certifier,
      who.outsideCertifier,
    ]) {
      expect(await status(person, 'GET', checklist(contractId))).toBe(403);
    }
    expect(await status(who.rivalFinance, 'GET', checklist(contractId))).toBe(404);
    const own = await json<MobilisationList>(who.rivalFinance, checklist(rivalContractId));
    expect(own.items).toEqual([]);
  });

  it('is kept by a contracting party whose role allows it', async () => {
    const body = facility(daysOn(10));
    for (const person of [who.director, who.finance, who.consultant, who.manager]) {
      expect(await status(person, 'POST', checklist(contractId), { body })).toBe(403);
      expect((await patch(person, late, move(late))).statusCode).toBe(403);
    }
    expect(await status(who.rivalFinance, 'POST', checklist(contractId), { body })).toBe(404);
    expect((await patch(who.rivalFinance, late, move(late))).statusCode).toBe(404);
    // An item is reached through its own contract only, even by a party of both contracts.
    const second = await mainContract(who.contractorFinance, 'ORD-3');
    const elsewhere = await patch(who.commercial, late, move(late), { contract: second });
    expect(elsewhere.statusCode, elsewhere.body).toBe(404);
  });

  it('shows what is late, and what was done after its date', async () => {
    const soon = await record<MobilisationItem>(
      who.commercial,
      checklist(contractId),
      facility(daysOn(0), 'Temporary water'),
    );
    expect([late.late, soon.late]).toEqual([true, false]);

    const done = await patch(who.commercial, late, move(late, { doneOn: daysOn(0) }));
    expect(done.statusCode, done.body).toBe(200);
    const after = done.json<MobilisationItem>();
    expect([after.late, after.doneLate, after.rowVersion]).toEqual([false, true, 2]);

    const dropped = await patch(
      who.commercial,
      soon,
      move(soon, { dueOn: daysOn(-5), withdrawn: true }),
    );
    expect(dropped.json<MobilisationItem>()).toMatchObject({ late: false, doneLate: false });

    expect((await patch(who.commercial, late, move(late))).statusCode).toBe(409);
    const future = await patch(who.commercial, after, move(after, { doneOn: daysOn(1) }));
    expect(future.statusCode, future.body).toBe(400);
    const url = `${checklist(contractId)}/${after.id}`;
    expect(await status(who.commercial, 'PATCH', url, { body: move(after) })).toBe(428);
  });

  it('is not done late when it is done on the day it was due', async () => {
    const today = await record<MobilisationItem>(
      who.commercial,
      checklist(contractId),
      facility(daysOn(0), 'Signboard'),
    );
    const done = await patch(who.commercial, today, move(today, { doneOn: daysOn(0) }));
    expect(done.json<MobilisationItem>()).toMatchObject({ late: false, doneLate: false });
  });

  it('keeps the first due date in sight, and audits the values before and after a move', async () => {
    const item = await record<MobilisationItem>(
      who.commercial,
      checklist(contractId),
      facility(daysOn(-2), 'Temporary power'),
    );
    const moved = await patch(who.commercial, item, move(item, { dueOn: daysOn(5) }));
    expect(moved.json<MobilisationItem>()).toMatchObject({
      dueOn: daysOn(5),
      firstDueOn: daysOn(-2),
      late: false,
    });

    const { rows } = await run(
      `select before_hash, after_hash from audit_event
        where record_id = $1 and action = 'mobilisation_item.updated'`,
      [item.id],
    );
    const dates = { doneOn: null, withdrawn: false };
    expect(rows).toEqual([
      {
        before_hash: hashState({ dueOn: daysOn(-2), ...dates }),
        after_hash: hashState({
          projectId: PROJECT,
          participantId: who.commercial.participantId,
          contractId,
          dueOn: daysOn(5),
          ...dates,
        }),
      },
    ]);
  });

  it('takes no amount in a title, and audits what changes', async () => {
    const body = facility(daysOn(3), 'Hoarding for AED 25,000');
    expect(await status(who.commercial, 'POST', checklist(contractId), { body })).toBe(422);
    const { rows } = await run(
      `select action from audit_event where record_id = $1 order by occurred_at, action`,
      [late.id],
    );
    expect(rows.map((row: { action: string }) => row.action)).toEqual([
      'mobilisation_item.created',
      'mobilisation_item.updated',
    ]);
  });

  it('cannot be read or written past the service by another party of the contract', async () => {
    const asConsultant = {
      tenantId: TENANT,
      projectId: PROJECT,
      participantId: who.consultant.participantId,
    };
    await expect(
      database.withScope(asConsultant, (tx) =>
        tx.execute(
          sql`insert into mobilisation_item
                (id, tenant_id, project_id, contract_id, kind, title, due_on, first_due_on,
                 added_by_participant_id, created_by, updated_by)
              values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${contractId}, 'other', 'x',
                 '2027-01-01', '2027-01-01', ${who.consultant.participantId}, ${who.consultant.userId},
                 ${who.consultant.userId})`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    // A party that keeps the checklist still cannot put another party's name on a line.
    await expect(
      database.withScope({ ...asConsultant, participantId: who.commercial.participantId }, (tx) =>
        tx.execute(
          sql`insert into mobilisation_item
                  (id, tenant_id, project_id, contract_id, kind, title, due_on, first_due_on,
                   added_by_participant_id, created_by, updated_by)
                values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${contractId}, 'other', 'x',
                   '2027-01-01', '2027-01-01', ${who.consultant.participantId},
                   ${who.commercial.userId}, ${who.commercial.userId})`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    const moved = await database.withScope(asConsultant, (tx) =>
      tx.execute(sql`update mobilisation_item set withdrawn = true returning id`),
    );
    expect(moved.rows).toEqual([]);
    const asRival = { ...asConsultant, participantId: who.rivalFinance.participantId };
    const seen = await database.withScope(asRival, (tx) =>
      tx.execute(sql`select 1 from mobilisation_item where contract_id = ${contractId}`),
    );
    expect(seen.rows).toEqual([]);
  });
});

/** Runs both requests while another transaction holds a lock, so that they meet there. */
async function meetAt<T>(
  lock: { readonly text: string; readonly values?: unknown[] },
  requests: () => readonly Promise<T>[],
): Promise<T[]> {
  const holder = await fixture.adminPool.connect();
  try {
    await holder.query('begin');
    await holder.query(lock.text, lock.values);
    const sent = Promise.all(requests());
    await expect
      .poll(async () => {
        const waiting = await run(
          `select 1 from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return waiting.rowCount;
      })
      .toBeGreaterThanOrEqual(2);
    await holder.query('commit');
    return await sent;
  } finally {
    await holder.query('rollback');
    holder.release();
  }
}

describe("the developer's representative", () => {
  it('reads the periods of the contract, and no rate or amount', async () => {
    const seats = seatsOn(run, TENANT);
    const representative = await seats.colleague(PROJECT, who.finance, 'project_manager');
    await setRole(representative, 'developer_representative');

    const list = await json<TermList>(representative, terms(contractId));
    expect([list.canAdd, list.showsMoney]).toEqual([false, false]);
    expect(await status(representative, 'GET', moneyTerms(contractId))).toBe(403);
    const rate = { key: 'retention_rate', basisPoints: 100, effectiveFrom: daysOn(0), clause: '1' };
    expect(await status(representative, 'POST', moneyTerms(contractId), { body: rate })).toBe(403);
  });
});

describe('the database, asked past the service', () => {
  const as = (participantId: string) => ({ tenantId: TENANT, projectId: PROJECT, participantId });

  it('takes no rate stated in the name of another company', async () => {
    await expect(
      database.withScope(as(who.finance.participantId), (tx) =>
        tx.execute(
          sql`insert into contract_money_term
                (id, tenant_id, project_id, contract_id, key, basis_points, effective_from, clause,
                 entered_by_participant_id, created_by)
              values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${contractId}, 'retention_rate', 1,
                 '2027-01-01', '1', ${who.contractorFinance.participantId}, ${who.finance.userId})`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('takes no notice served on a company that is not on the contract', async () => {
    const served = (recipient: string) =>
      database.withScope(as(who.commercial.participantId), (tx) =>
        tx.execute(
          sql`insert into contract_notice
                (id, tenant_id, project_id, contract_id, number, kind, subject, clause, served_on,
                 served_by_participant_id, served_to_participant_ids, created_by)
              values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${contractId}, 900, 'claim', 's',
                 '1', '2027-01-01', ${who.commercial.participantId},
                 array[${recipient}]::uuid[], ${who.commercial.userId})`,
        ),
      );
    await expect(served(who.rivalFinance.participantId)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
  });
});

describe('two people at once', () => {
  it('serve two notices on one contract, each with its own number', async () => {
    const serve = () => call(who.commercial, 'POST', NOTICES, { body: noticeBody() });
    // Reads pass and writes wait, so both would take the same number without the lock on it.
    const answers = await meetAt({ text: 'lock table contract_notice in exclusive mode' }, () => [
      serve(),
      serve(),
    ]);
    expect(answers.map((answer) => answer.statusCode)).toEqual([201, 201]);
    const numbers = answers.map((answer) => answer.json<NoticeDetail>().number);
    expect(new Set(numbers).size).toBe(2);
  });

  it('answer one notice once', async () => {
    const served = await record<NoticeDetail>(who.commercial, NOTICES, noticeBody());
    const answers = await meetAt(
      { text: 'select 1 from contract_notice where id = $1 for update', values: [served.id] },
      () => [close(who.director, served, 'replied'), close(who.certifier, served, 'replied')],
    );
    expect(answers.map((answer) => answer.json<{ code?: string }>().code ?? 'ok').sort()).toEqual([
      'CONTRACT_NOTICE_CLOSED',
      'ok',
    ]);
  });
});
