/**
 * A project with a signed-in person of each side of a handover, on the real application, sessions,
 * tables and row-level security; only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { CloseoutItemDetail, CloseoutItemList } from '@pm/contracts';
import { afterAll, beforeAll, expect } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { type Person, seatsOn } from './seats.js';
import { startWorkflowPostgres } from './workflow-postgres.js';

export const TENANT = randomUUID();
export const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
export const BASE = `/api/v1/projects/${PROJECT}`;
export const ITEMS = `${BASE}/closeout-items`;

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
export let fixture: Fixture;
export let app: StartedAuthApp;

export const who = {} as Record<
  'contractor' | 'rival' | 'director' | 'lead' | 'surveyor' | 'stranger' | 'representative',
  Person
>;
export let subcontractor: string;
const browsers = new Map<Person, Browser>();

export const run = <Row extends object = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => fixture.adminPool.query<Row>(text, values);

export async function browserOf(person: Person): Promise<Browser> {
  const known = browsers.get(person);
  if (known !== undefined) return known;
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  browsers.set(person, browser);
  return browser;
}

interface Sent {
  readonly body?: object;
  readonly version?: number;
  readonly key?: string;
}

export async function call(
  person: Person,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  options: Sent = {},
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

export async function ok<T>(status: number, ...args: Parameters<typeof call>): Promise<T> {
  const response = await call(...args);
  expect(response.statusCode, response.body).toBe(status);
  return response.json<T>();
}

export const refused = async (status: number, code: string, ...args: Parameters<typeof call>) => {
  const response = await call(...args);
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json<{ code: string }>().code).toBe(code);
};

export const list = (person: Person) => ok<CloseoutItemList>(200, person, 'GET', ITEMS);
export const read = (person: Person, id: string) =>
  ok<CloseoutItemDetail>(200, person, 'GET', `${ITEMS}/${id}`);
export const itemOf = async (person: Person, category: string): Promise<CloseoutItemDetail> => {
  const found = (await list(person)).items.find((item) => item.category === category);
  expect(found).toBeDefined();
  return read(person, found?.id ?? '');
};

/** A clean file of an item, as the upload and the scanner would leave it. */
export async function cleanFile(itemId: string, person: Person, status = 'clean'): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key)
     values ($1, $2, $3, 'closeout_item', $4, $5, 'manual.pdf', 'application/pdf', 1024, $6, $7)`,
    [id, TENANT, PROJECT, itemId, person.userId, status, `t/${TENANT}/${PROJECT}/stored/${id}`],
  );
  return id;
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
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
}

/** Seeds the project before the tests of a file and stops everything after them. */
export function useHandoverProject(
  host: 'director' | 'lead' = 'director',
  env: Record<string, string> = {},
): void {
  beforeAll(async () => {
    fixture = await startWorkflowPostgres();
    await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
    for (const [id, code] of [
      [PROJECT, 'TWR'],
      [OTHER_PROJECT, 'OTH'],
    ]) {
      await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', $3)`, [
        id,
        TENANT,
        code,
      ]);
      await run(
        `insert into project_stage_transitions
         (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
          evidence_id)
       values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
        [TENANT, id, randomUUID()],
      );
    }
    const people = seatsOn(run, TENANT);
    who.contractor = await people.seat(PROJECT);
    who.rival = await people.seat(PROJECT);
    who.director = await people.seat(PROJECT);
    who.lead = await people.seat(PROJECT);
    who.surveyor = await people.seat(PROJECT);
    who.stranger = await people.seat(OTHER_PROJECT);
    who.representative = await people.seat(PROJECT);
    await company(who.contractor, 'main_contractor', 'project_manager', 'Ironbark');
    await company(who.rival, 'enabling_contractor', 'project_manager', 'Rival');
    await company(who.director, 'developer', 'project_director', 'Cedar Developments');
    // The developer or the consultant hosts the installation (L-084), and it never changes.
    await run(`update organisations set tenant_owned = true where id = $1`, [
      who[host].organisationId,
    ]);
    await company(who.lead, 'lead_consultant', 'lead_consultant_design_manager', 'Keystone');
    await company(who.surveyor, 'enabling_contractor', 'quantity_surveyor', 'Surveyors');
    await company(who.representative, 'developer', 'developer_representative', 'Cedar Holding');
    subcontractor = await people.organisation('Pumps LLC');
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, $4, 'nominated_subcontractor', 'active', 'record_only')`,
      [randomUUID(), TENANT, PROJECT, subcontractor],
    );
    app = await startAuthApp(env, undefined, fixture.createAppDatabase(4));
  }, 240_000);

  afterAll(async () => {
    await closeAuthApps();
    await fixture.stop();
  });
}
