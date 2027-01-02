/**
 * The bill of quantities as signed-in people use it: the real application, sessions, tables and
 * row-level security, with one person of each party. Only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { BoqBillDetail, BoqItem, BoqItemList, BoqPriceList } from '@pm/contracts';
import { expect } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { type Person, seatsOn } from './seats.js';
import { startWorkflowPostgres } from './workflow-postgres.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
export const BILLS = `/api/v1/projects/${PROJECT}/boq-bills`;

export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
export interface Sent {
  readonly body?: object;
  readonly version?: number;
  /** The idempotency key of a `POST`; a new one for each call unless given. */
  readonly key?: string;
}
export type BoqSeat =
  | 'commercial'
  | 'surveyor'
  | 'manager'
  | 'foreman'
  | 'rival'
  | 'finance'
  | 'representative'
  | 'pmc'
  | 'consultant';

export const file = (...rows: string[]) => ({
  contentBase64: Buffer.from(rows.join('\n'), 'utf8').toString('base64'),
});
export const HEAD = 'Item No,Description,Unit,Qty,Rate,Amount';
export const errorsOf = (response: { json: () => unknown }) =>
  response.json() as { code: string; errors?: { path: string; message: string }[] };

export const ITEM_INPUT = {
  sectionId: null,
  itemNo: 'A1',
  descriptionEn: 'Blinding concrete',
  descriptionAr: '',
  unit: 'm³',
  quantity: '12.5',
  kind: 'measured',
} as const;

export async function startBoqApp() {
  const fixture = await startWorkflowPostgres();
  const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);
  const who = await seatEveryParty(run);
  const logLines: string[] = [];
  const app: StartedAuthApp = await startAuthApp(
    { LOG_LEVEL: 'trace' },
    { write: (line) => logLines.push(line) },
    fixture.createAppDatabase(6),
  );
  const browsers = new Map<Person, Browser>();

  async function call(person: Person, method: Method, url: string, options: Sent = {}) {
    let browser = browsers.get(person);
    if (browser === undefined) {
      browser = new Browser(app);
      await browser.signIn(person.subject);
      browsers.set(person, browser);
    }
    const headers = {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      ...(method === 'POST' ? { 'idempotency-key': `"${options.key ?? randomUUID()}"` } : {}),
      ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
    };
    return browser.request(method, url, method === 'GET' ? {} : headers, undefined, options.body);
  }

  /** The response of a call that must succeed. */
  async function ok(person: Person, method: Method, url: string, options: Sent = {}) {
    const response = await call(person, method, url, options);
    expect(response.statusCode, response.body).toBeLessThan(300);
    return response;
  }

  const newBill = async (person: Person, title = 'Substructure') =>
    (await ok(person, 'POST', BILLS, { body: { title } })).json<BoqBillDetail>();
  const addItem = async (person: Person, billId: string, body: object = ITEM_INPUT) =>
    (await ok(person, 'POST', `${BILLS}/${billId}/items`, { body })).json<BoqItem>();
  const itemsOf = async (person: Person, billId: string) =>
    (await ok(person, 'GET', `${BILLS}/${billId}/items`)).json<BoqItemList>().items;
  const pricesOf = async (person: Person, billId: string) =>
    (await ok(person, 'GET', `${BILLS}/${billId}/prices`)).json<BoqPriceList>();

  const stop = async () => {
    await closeAuthApps();
    await fixture.stop();
  };

  return { who, run, call, ok, newBill, addItem, itemsOf, pricesOf, logLines, stop };
}

export type BoqApp = Awaited<ReturnType<typeof startBoqApp>>;

type Run = (text: string, values?: unknown[]) => Promise<unknown>;

const ALL = `'{"disciplines": "all", "locations": "all"}'`;

async function seatEveryParty(run: Run): Promise<Record<BoqSeat, Person>> {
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
  const setRole = (person: Person, role: string) =>
    run(
      `update project_member_roles set role_key = $2, abac_conditions = ${ALL}
        where project_member_id = (select id from project_members where user_id = $1)`,
      [person.userId, role],
    );
  const company = async (partyType: string, role: string, name: string) => {
    const person = await people.seat(PROJECT);
    await run(
      `update organisations set party_types = array[$2], legal_name_en = $3 where id = $1`,
      [person.organisationId, partyType, name],
    );
    await run(`update participants set party_type = $2 where id = $1`, [
      person.participantId,
      partyType,
    ]);
    await setRole(person, role);
    return person;
  };
  const colleague = async (of: Person, role: string) => {
    const person = await people.colleague(PROJECT, of, role);
    await setRole(person, role);
    return person;
  };
  const commercial = await company('main_contractor', 'commercial_manager', 'Ironbark');
  const finance = await company('developer', 'developer_finance', 'Cedar');
  return {
    commercial,
    finance,
    surveyor: await colleague(commercial, 'quantity_surveyor'),
    manager: await colleague(commercial, 'project_manager'),
    foreman: await colleague(commercial, 'foreman'),
    representative: await colleague(finance, 'developer_representative'),
    rival: await company('enabling_contractor', 'commercial_manager', 'Rival'),
    pmc: await company('pmc', 'developer_representative', 'Manager'),
    consultant: await company('lead_consultant', 'consultant_quantity_surveyor', 'Keystone'),
  };
}
