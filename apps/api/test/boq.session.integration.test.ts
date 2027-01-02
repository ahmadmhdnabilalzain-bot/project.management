/**
 * The bill of quantities as signed-in people use it (slice BOQ-1): only the company that owns a
 * bill reads it, a file is taken whole or not at all, and a price appears in the price routes
 * alone. Real application, sessions, tables and row-level security; only the identity provider is a
 * stand-in.
 */
import { randomUUID } from 'node:crypto';
import type {
  BoqBillDetail,
  BoqBillList,
  BoqItem,
  BoqItemList,
  BoqItemPrice,
  BoqPriceList,
} from '@pm/contracts';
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
const BILLS = `${BASE}/boq-bills`;
/** Digits that occur nowhere else, so that a search of logs and tables can find them. */
const RATE = 987_654_321;

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
let fixture: Fixture;
let app: StartedAuthApp;
let database: Database;

const who = {} as Record<
  | 'commercial'
  | 'surveyor'
  | 'foreman'
  | 'rival'
  | 'finance'
  | 'representative'
  | 'pmc'
  | 'consultant',
  Person
>;
const OTHERS = ['rival', 'finance', 'representative', 'pmc', 'consultant'] as const;
const browsers = new Map<Person, Browser>();
const logLines: string[] = [];

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function call(
  person: Person,
  method: Method,
  url: string,
  options: { readonly body?: object; readonly version?: number } = {},
) {
  let browser = browsers.get(person);
  if (browser === undefined) {
    browser = new Browser(app);
    await browser.signIn(person.subject);
    browsers.set(person, browser);
  }
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(method, url, method === 'GET' ? {} : headers, undefined, options.body);
}

async function ok<T>(
  person: Person,
  method: Method,
  url: string,
  options: { readonly body?: object; readonly version?: number } = {},
): Promise<T> {
  const response = await call(person, method, url, options);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return (response.body === '' ? undefined : response.json()) as T;
}

const file = (...rows: string[]) => ({
  contentBase64: Buffer.from(rows.join('\n'), 'utf8').toString('base64'),
});
const HEAD = 'Item No,Description,Unit,Qty,Rate,Amount';
const errorsOf = (response: { json: <T>() => T }) =>
  response.json<{ code: string; errors?: { path: string; message: string }[] }>();

const newBill = (person: Person, title = 'Substructure') =>
  ok<BoqBillDetail>(person, 'POST', BILLS, { body: { title } });
const itemsOf = async (person: Person, billId: string) =>
  (await ok<BoqItemList>(person, 'GET', `${BILLS}/${billId}/items`)).items;
const pricesOf = (person: Person, billId: string) =>
  ok<BoqPriceList>(person, 'GET', `${BILLS}/${billId}/prices`);

const ITEM_INPUT = {
  sectionId: null,
  itemNo: 'A1',
  descriptionEn: 'Blinding concrete',
  descriptionAr: '',
  unit: 'm³',
  quantity: '12.5',
  kind: 'measured',
} as const;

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
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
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
  for (const name of ['commercial', 'rival', 'finance', 'pmc', 'consultant'] as const) {
    who[name] = await people.seat(PROJECT);
  }
  await company(who.commercial, 'main_contractor', 'commercial_manager', 'Ironbark');
  await company(who.rival, 'enabling_contractor', 'commercial_manager', 'Rival');
  await company(who.finance, 'developer', 'developer_finance', 'Cedar');
  await company(who.pmc, 'pmc', 'developer_representative', 'Manager');
  await company(who.consultant, 'lead_consultant', 'consultant_quantity_surveyor', 'Keystone');
  const colleague = async (of: Person, role: string) => {
    const person = await people.colleague(PROJECT, of, role);
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
        where project_member_id = (select id from project_members where user_id = $1)`,
      [person.userId],
    );
    return person;
  };
  who.surveyor = await colleague(who.commercial, 'quantity_surveyor');
  who.foreman = await colleague(who.commercial, 'foreman');
  who.representative = await colleague(who.finance, 'developer_representative');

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

describe('a bill of one company', () => {
  let billId: string;

  beforeAll(async () => {
    billId = (await newBill(who.commercial)).id;
    const item = await ok<BoqItem>(who.commercial, 'POST', `${BILLS}/${billId}/items`, {
      body: ITEM_INPUT,
    });
    await ok(who.commercial, 'PUT', `${BILLS}/${billId}/items/${item.id}/price`, {
      body: { currency: 'AED', rateMinor: RATE },
    });
  });

  it('is read by a colleague, with quantities apart from prices', async () => {
    const [item] = await itemsOf(who.surveyor, billId);
    const prices = await pricesOf(who.surveyor, billId);

    expect(item).toMatchObject({ itemNo: 'A1', quantity: '12.5' });
    expect(JSON.stringify(item)).not.toContain(String(RATE));
    // 12.5 m³ at the rate, rounded half up to one minor unit.
    expect(prices).toMatchObject({
      prices: [{ itemId: item?.id, rateMinor: RATE, amountMinor: 12_345_679_013 }],
      totalMinor: '12345679013',
    });
  });

  it.each(OTHERS)('does not exist for the %s, on every route', async (name) => {
    const person = who[name];
    const item = (await itemsOf(who.commercial, billId))[0];
    const bill = `${BILLS}/${billId}`;
    const routes: [Method, string, object?][] = [
      ['GET', bill],
      ['GET', `${bill}/items`],
      ['POST', `${bill}/items`, ITEM_INPUT],
      ['PUT', `${bill}/items/${String(item?.id)}`, ITEM_INPUT],
      ['DELETE', `${bill}/items/${String(item?.id)}`],
      ['POST', `${bill}/import`, file(HEAD, '1,x,m,1,,')],
      ['GET', `${bill}/prices`],
      ['PUT', `${bill}/items/${String(item?.id)}/price`, { currency: 'AED', rateMinor: 1 }],
      ['POST', `${bill}/prices/import`, file(HEAD, 'A1,x,m³,1,1,')],
    ];
    for (const [method, url, body] of routes) {
      const response = await call(person, method, url, {
        version: 1,
        ...(body === undefined ? {} : { body }),
      });
      expect(response.statusCode, `${method} ${url} ${response.body}`).toBe(404);
    }
    const listed = await call(person, 'GET', BILLS);
    if (listed.statusCode === 200) expect(listed.json<BoqBillList>().items).toEqual([]);
    else expect(listed.statusCode).toBe(403);
  });

  it('is closed to a person of the company whose role holds no permission of it', async () => {
    for (const url of [BILLS, `${BILLS}/${billId}`, `${BILLS}/${billId}/prices`]) {
      expect((await call(who.foreman, 'GET', url)).statusCode, url).toBe(403);
    }
    expect((await call(who.foreman, 'POST', BILLS, { body: { title: 'x' } })).statusCode).toBe(403);
  });

  it('leaves no price in a log, an audit entry or an event', async () => {
    const { rows } = await run(
      `select coalesce(string_agg(t.row, ' '), '') as everything from (
         select row_to_json(a)::text as row from audit_event a
         union all select row_to_json(o)::text from outbox_event o) t`,
    );
    expect(JSON.stringify(rows)).not.toContain(String(RATE));
    expect(logLines.join('\n')).not.toContain(String(RATE));
  });
});

describe('a file of quantities', () => {
  const rows = (bad: boolean) => [
    HEAD,
    'A,Concrete works',
    ...Array.from({ length: 500 }, (_, index) => {
      const quantity = bad && index === 250 ? 'twelve' : '2';
      return `A.${String(index + 1)},Column ${String(index + 1)},m3,${quantity},,`;
    }),
  ];

  it('is saved not at all with one bad row, which is named, and whole once fixed', async () => {
    const { id } = await newBill(who.commercial, 'Frame');
    const refused = await call(who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(...rows(true)),
    });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(errorsOf(refused)).toMatchObject({
      code: 'BOQ_IMPORT_REFUSED',
      errors: [{ path: 'rows.253.quantity', message: 'QUANTITY_INVALID' }],
    });
    expect(await itemsOf(who.commercial, id)).toEqual([]);

    const loaded = await ok(who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(...rows(false)),
    });
    expect(loaded).toEqual({ sectionCount: 1, itemCount: 500 });
    const detail = await ok<BoqBillDetail>(who.commercial, 'GET', `${BILLS}/${id}`);
    const first = await ok<BoqItemList>(who.commercial, 'GET', `${BILLS}/${id}/items`);
    const second = await ok<BoqItemList>(
      who.commercial,
      'GET',
      `${BILLS}/${id}/items?after=${String(first.nextAfter)}`,
    );
    expect(detail).toMatchObject({ itemCount: 500, sections: [{ code: 'A' }] });
    expect([first.items.length, second.items[0]?.itemNo]).toEqual([200, 'A.201']);
    expect(first.items[0]?.sectionId).toBe(detail.sections[0]?.id);
  });

  it('is refused for an amount or unseen characters in a shared text', async () => {
    const { id } = await newBill(who.commercial, 'Texts');
    const refused = await call(who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(HEAD, '1,Allow AED 5000 for signage,m,1,,', '2,Wall\u200bpaint,m,1,,'),
    });
    expect(errorsOf(refused).errors?.map((error) => [error.path, error.message])).toEqual([
      ['rows.2.descriptionEn', 'AMOUNT_IN_TEXT'],
    ]);
    expect(await itemsOf(who.commercial, id)).toEqual([]);
  });

  it('keeps the price of an item whose number and unit stay, and drops the others', async () => {
    const { id } = await newBill(who.commercial, 'Again');
    const load = (...items: string[]) =>
      ok(who.commercial, 'POST', `${BILLS}/${id}/import`, { body: file(HEAD, ...items) });
    await load('1,Wall,m2,10,,', '2,Floor,m2,20,,');
    const priced = await ok(who.commercial, 'POST', `${BILLS}/${id}/prices/import`, {
      body: file(HEAD, '1,x,m2,10,25.50,', '2,x,m2,20,30,', '9,x,m2,1,1,'),
    });
    expect(priced).toEqual({ priced: 2, unmatched: 1 });

    await load('2,Floor screed,m2,40,,', '1,Wall,m3,10,,');

    const [floor, wall] = await itemsOf(who.commercial, id);
    expect((await pricesOf(who.commercial, id)).prices).toEqual([
      expect.objectContaining({ itemId: floor?.id, rateMinor: 3000, amountMinor: 120_000 }),
    ]);
    expect(wall?.unit).toBe('m³');
  });

  it('refuses a price file that puts a sum on measured work', async () => {
    const { id } = await newBill(who.commercial, 'Sums');
    await ok(who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(HEAD, '1,Wall,m2,10,,'),
    });
    const refused = await call(who.commercial, 'POST', `${BILLS}/${id}/prices/import`, {
      body: file(HEAD, '1,x,LS,1,,500'),
    });
    expect(errorsOf(refused).errors).toEqual([{ path: 'rows.2.rate', message: 'KIND_MISMATCH' }]);
    expect((await pricesOf(who.commercial, id)).prices).toEqual([]);
  });
});

describe('changing an item', () => {
  let billId: string;
  let item: BoqItem;

  beforeAll(async () => {
    billId = (await newBill(who.commercial, 'Changes')).id;
    item = await ok<BoqItem>(who.commercial, 'POST', `${BILLS}/${billId}/items`, {
      body: ITEM_INPUT,
    });
  });

  const priceUrl = () => `${BILLS}/${billId}/items/${item.id}/price`;

  it('needs the version it was read at, for the item and for its price', async () => {
    const price = await ok<BoqItemPrice>(who.commercial, 'PUT', priceUrl(), {
      body: { currency: 'AED', rateMinor: 100 },
    });
    const blind = await call(who.commercial, 'PUT', priceUrl(), {
      body: { currency: 'AED', rateMinor: 200 },
    });
    const stale = await call(who.commercial, 'PUT', `${BILLS}/${billId}/items/${item.id}`, {
      body: ITEM_INPUT,
      version: item.rowVersion + 1,
    });

    expect([blind.statusCode, stale.statusCode]).toEqual([409, 409]);
    await ok(who.commercial, 'PUT', priceUrl(), {
      body: { currency: 'AED', rateMinor: 200 },
      version: price.rowVersion,
    });
  });

  it('takes no sum while it is measured, and loses its rate when it becomes a sum', async () => {
    const wrong = await call(who.commercial, 'PUT', priceUrl(), {
      body: { currency: 'AED', lumpSumMinor: 100 },
    });
    expect(errorsOf(wrong).code).toBe('BOQ_KIND_MISMATCH');

    await ok(who.commercial, 'PUT', `${BILLS}/${billId}/items/${item.id}`, {
      body: { ...ITEM_INPUT, kind: 'lump_sum', quantity: '1' },
      version: item.rowVersion,
    });

    expect((await pricesOf(who.commercial, billId)).prices).toEqual([]);
  });

  it('refuses a number another item has', async () => {
    const again = await call(who.commercial, 'POST', `${BILLS}/${billId}/items`, {
      body: ITEM_INPUT,
    });
    expect(errorsOf(again).code).toBe('BOQ_ITEM_NO_TAKEN');
  });

  it('takes a bill under a contract only from a company that is a party to it', async () => {
    const response = await call(who.commercial, 'POST', BILLS, {
      body: { title: 'x', contractId: randomUUID() },
    });
    expect(errorsOf(response).code).toBe('BOQ_CONTRACT_INVALID');
  });
});
