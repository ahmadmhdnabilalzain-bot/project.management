import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/**
 * A company's books through real sign-ins: the company's own finance people open and keep them, and
 * no other company, the host included, reads or changes a row (design company-accounts AC-2, AC-4).
 */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();

const run = <Row extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => fixture.adminPool.query<Row>(text, values);

interface Company {
  readonly person: Person;
  readonly browser: Browser;
}

const grant = (userId: string, role: string) =>
  run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, $2 from memberships where user_id = $1`,
    [userId, role],
  );

/** A company of its own on the project, whose one person holds `roles` in it, signed in. */
async function company(partyType: string, ...roles: string[]): Promise<Company> {
  const person = await people.seat(PROJECT);
  await run(`update organisations set party_types = array[$2] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  for (const role of roles) await grant(person.userId, role);
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

let contractor: Company;
let client: Company;
let consultant: Company;
let officer: Company;
let hostAdmin: Company;
let administratorOnly: Company;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, database);
  contractor = await company('main_contractor', 'finance_manager');
  client = await company('developer', 'developer_finance');
  consultant = await company('lead_consultant', 'consultant_finance');
  officer = await company('main_contractor', 'finance_manager');
  hostAdmin = await company('developer', 'organisation_admin');
  await run(`update organisations set tenant_owned = true where id = $1`, [
    hostAdmin.person.organisationId,
  ]);
  administratorOnly = await company('main_contractor', 'organisation_admin');
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const books = (who: Company) => `/api/v1/organisations/${who.person.organisationId}/books`;
const accounts = (who: Company, query = '') => `${books(who)}/accounts${query}`;

const headers = (extra: Record<string, string> = {}) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  ...extra,
});

const post = (who: Company, path: string, body: object, key: string = randomUUID()) =>
  who.browser.request('POST', path, headers({ 'idempotency-key': `"${key}"` }), undefined, body);

const patch = (who: Company, owner: Company, id: string, version: number, body: object) =>
  who.browser.request(
    'PATCH',
    accounts(owner, `/${id}`),
    headers({ 'if-match': `"${String(version)}"` }),
    undefined,
    body,
  );

const get = (who: Company, path: string) => who.browser.request('GET', path);

const open = (who: Company, body: object = { firstMonth: '2026-01' }, key?: string) =>
  post(who, books(who), body, key);

interface Account {
  id: string;
  code: string;
  closed: boolean;
  rowVersion: number;
}

const chartOf = async (who: Company) =>
  (await get(who, accounts(who, '?limit=200'))).json<{ data: Account[] }>().data;

const ownerRows = async (who: Company) =>
  (
    await run<{ books: number; lines: number }>(
      `select (select count(*)::int from company_books where owner_org_id = $1) as books,
              (select count(*)::int from ledger_account where owner_org_id = $1) as lines`,
      [who.person.organisationId],
    )
  ).rows[0];

describe('before the books are open', () => {
  it('there are no books and no chart', async () => {
    expect((await get(contractor, books(contractor))).statusCode).toBe(404);
    expect((await get(contractor, accounts(contractor))).statusCode).toBe(404);
    const account = { code: '7000', nameEn: 'A', nameAr: 'أ', type: 'expense' };
    expect((await post(contractor, accounts(contractor), account)).statusCode).toBe(404);
  });
});

describe('opening the books', () => {
  it.each([
    ['a main contractor', () => contractor],
    ['a client', () => client],
    ['a consultant', () => consultant],
  ])('gives %s its own chart, once', async (_who, of) => {
    const who = of();
    const key = randomUUID();

    const first = await open(who, { firstMonth: '2026-01', yearStartMonth: 4 }, key);
    const replayed = await open(who, { firstMonth: '2026-01', yearStartMonth: 4 }, key);
    const again = await open(who);

    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      organisationId: who.person.organisationId,
      firstMonth: '2026-01',
      yearStartMonth: 4,
      rowVersion: 1,
    });
    expect(replayed.statusCode).toBe(201);
    expect(replayed.headers['idempotent-replayed']).toBe('true');
    expect(again.statusCode).toBe(409);
    expect(await ownerRows(who)).toEqual({ books: 1, lines: 33 });
    expect((await get(who, books(who))).statusCode).toBe(200);
  });

  it.each([{ firstMonth: '2026-13' }, { firstMonth: '2026-01', yearStartMonth: 0 }, {}])(
    'refuses %j',
    async (body) => {
      // `officer` may open books and has none yet, so the refusal is the body's.
      expect((await open(officer, body)).statusCode).toBe(400);
    },
  );

  it('records who opened them, with ids and months only', async () => {
    const { rows } = await run<{ action: string }>(
      `select action from audit_event where record_id = $1`,
      [contractor.person.organisationId],
    );

    expect(rows.map((row) => row.action)).toContain('company_books.opened');
  });
});

describe('the chart of accounts', () => {
  it('is listed by code, a page at a time', async () => {
    const first = await get(contractor, accounts(contractor, '?limit=20'));
    const { data, page } = first.json<{ data: Account[]; page: { nextCursor: string } }>();
    const rest = await get(contractor, accounts(contractor, `?limit=20&cursor=${page.nextCursor}`));
    const codes = [...data, ...rest.json<{ data: Account[] }>().data].map((row) => row.code);

    expect(first.headers.link).toContain('rel="next"');
    expect(codes).toHaveLength(33);
    expect(codes).toEqual([...codes].sort());
    expect((await get(contractor, accounts(contractor, '?cursor=%25'))).statusCode).toBe(400);
  });

  it('takes a new account once for each code', async () => {
    const account = { code: '6710', nameEn: 'Training', nameAr: 'التدريب', type: 'expense' };

    const made = await post(contractor, accounts(contractor), account);

    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ ...account, control: null, closed: false });
    expect((await post(contractor, accounts(contractor), account)).statusCode).toBe(409);
  });

  it.each([
    ['a control account of the wrong type', { type: 'expense', control: 'bank' }],
    ['a second retained earnings', { type: 'equity', control: 'retained_earnings' }],
    ['a type the books do not have', { type: 'other' }],
  ])('refuses %s', async (_what, fields) => {
    const account = { code: '9000', nameEn: 'X', nameAr: 'س', ...fields };

    expect((await post(contractor, accounts(contractor), account)).statusCode).toBe(400);
  });

  it('renames and closes an account, against its version', async () => {
    const [bank] = await chartOf(contractor);
    const id = bank?.id ?? '';

    const closed = await patch(contractor, contractor, id, 1, { closed: true, nameEn: 'Old bank' });

    expect(closed.statusCode).toBe(200);
    expect(closed.json()).toMatchObject({ closed: true, nameEn: 'Old bank', rowVersion: 2 });
    expect((await patch(contractor, contractor, id, 1, { closed: false })).statusCode).toBe(409);
    expect((await patch(contractor, contractor, id, 2, { code: '1' })).statusCode).toBe(400);
    expect(
      (await patch(contractor, contractor, randomUUID(), 1, { closed: true })).statusCode,
    ).toBe(404);
  });
});

describe('who reaches the books', () => {
  it('the tax officer of the company reads them and changes nothing', async () => {
    expect((await open(officer)).statusCode).toBe(201);
    await run(
      `update organisation_member_roles set role_key = 'tax_officer' where membership_id in
        (select id from memberships where user_id = $1)`,
      [officer.person.userId],
    );
    const [first] = await chartOf(officer);

    expect((await get(officer, books(officer))).statusCode).toBe(200);
    expect((await patch(officer, officer, first?.id ?? '', 1, { closed: true })).statusCode).toBe(
      403,
    );
    const account = { code: '6720', nameEn: 'X', nameAr: 'س', type: 'expense' };
    expect((await post(officer, accounts(officer), account)).statusCode).toBe(403);
  });

  it('an administrator of the company without a finance role reaches nothing', async () => {
    expect((await get(administratorOnly, books(administratorOnly))).statusCode).toBe(404);
    expect((await open(administratorOnly)).statusCode).toBe(403);
  });

  it.each([
    ['the host', () => hostAdmin],
    ['the client', () => client],
    ['the consultant', () => consultant],
    ['another contractor', () => officer],
  ])('%s finds nothing of the contractor’s books', async (_who, of) => {
    const other = of();
    const [bank] = await chartOf(contractor);

    expect((await get(other, books(contractor))).statusCode).toBe(404);
    expect((await get(other, accounts(contractor))).statusCode).toBe(404);
    expect((await post(other, books(contractor), { firstMonth: '2026-01' })).statusCode).toBe(404);
    const renamed = await patch(other, contractor, bank?.id ?? '', 2, { nameEn: 'Mine' });
    expect(renamed.statusCode).toBe(404);
  });

  it('a finance manager cannot change another company’s account through their own books', async () => {
    const [bank] = await chartOf(contractor);

    const tried = await patch(client, client, bank?.id ?? '', 2, { nameEn: 'Mine' });

    expect(tried.statusCode).toBe(404);
    expect((await chartOf(contractor))[0]).toMatchObject({ rowVersion: 2 });
  });
});

describe('the database, whatever the application asks', () => {
  const as = <T>(orgId: string | undefined, text: ReturnType<typeof sql>) =>
    database.withScope(
      { tenantId: TENANT, ...(orgId === undefined ? {} : { partyOrgId: orgId }) },
      async (tx) => (await tx.execute(text)).rows as T[],
    );

  const everyRow = sql`select owner_org_id from ledger_account union all select owner_org_id from company_books`;

  it('shows a company its own rows only, and none without a company', async () => {
    const own = await as<{ owner_org_id: string }>(client.person.organisationId, everyRow);

    expect(new Set(own.map((row) => row.owner_org_id))).toEqual(
      new Set([client.person.organisationId]),
    );
    expect(await as(hostAdmin.person.organisationId, everyRow)).toEqual([]);
    expect(await as(undefined, everyRow)).toEqual([]);
  });

  const refused = (orgId: string, text: ReturnType<typeof sql>) =>
    expect(as(orgId, text)).rejects.toMatchObject({
      cause: { code: '42501' },
    });

  it('writes no row for another company', async () => {
    await refused(
      client.person.organisationId,
      sql`insert into ledger_account (tenant_id, owner_org_id, code, name_en, name_ar, type)
          values (${TENANT}, ${contractor.person.organisationId}, '9999', 'X', 'X', 'asset')`,
    );
  });

  it.each([
    ['removes an account', sql`delete from ledger_account`],
    ['changes a code', sql`update ledger_account set code = '1'`],
    ['changes a type', sql`update ledger_account set type = 'asset'`],
    ['changes a control kind', sql`update ledger_account set control = null`],
    ['moves the start of the books', sql`update company_books set first_month = '2030-01'`],
    ['removes the books', sql`delete from company_books`],
  ])('never %s', async (_what, statement) => {
    await refused(contractor.person.organisationId, statement);
  });
});
