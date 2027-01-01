/** The site the emergency tree's session tests run on. */
import { randomUUID } from 'node:crypto';
import type { EmergencyEntryView, EmergencyPlanView } from '@pm/contracts';
import { expect } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

export const TENANT = randomUUID();
export const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
export const ROLE = randomUUID();
export const BASE = `/api/v1/projects/${PROJECT}`;
export const PHONE = '+971000000111';
export const OTHER_PHONE = '+971000000222';

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
const people = new Map<string, Person>();
const browsers = new Map<string, Browser>();

export const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

export const PARTIES = [
  ['hse', 'main_contractor', 'hse_manager'],
  ['manager', 'main_contractor', 'project_manager'],
  ['foreman', 'main_contractor', 'foreman'],
  ['resident', 'supervision_consultant', 'resident_engineer'],
  ['representative', 'developer', 'developer_representative'],
] as const;

async function company(project: string, partyType: string, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(project);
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
    [person.userId, role],
  );
  return person;
}

export const who = (name: string): Person => {
  const person = people.get(name);
  if (!person) throw new Error(`Nobody is called ${name}.`);
  return person;
};

export async function as(name: string): Promise<Browser> {
  let browser = browsers.get(name);
  if (!browser) {
    browser = new Browser(app);
    await browser.signIn(who(name).subject);
    browsers.set(name, browser);
  }
  return browser;
}

const headers = (extra: Record<string, string> = {}) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  ...extra,
});

export async function post(name: string, url: string, body?: object, key: string = randomUUID()) {
  const browser = await as(name);
  return browser.request(
    'POST',
    `${BASE}${url}`,
    headers({ 'idempotency-key': `"${key}"` }),
    undefined,
    body,
  );
}

export async function patch(name: string, url: string, version: number, body: object) {
  const browser = await as(name);
  return browser.request(
    'PATCH',
    `${BASE}${url}`,
    headers({ 'if-match': `"${String(version)}"` }),
    undefined,
    body,
  );
}

export async function tree(name = 'hse'): Promise<EmergencyPlanView> {
  const response = await (await as(name)).request('GET', `${BASE}/emergency-plan`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<EmergencyPlanView>();
}

export const ok = (response: { statusCode: number; body: string }): EmergencyPlanView => {
  expect(response.statusCode, response.body).toBe(200);
  return JSON.parse(response.body) as EmergencyPlanView;
};

export const list = (view: EmergencyPlanView, kind: string): EmergencyEntryView[] =>
  view.entries.filter((entry) => entry.emergencyKind === kind);

export const line = (emergencyKind: string, target: object, label = 'Fire warden') => ({
  emergencyKind,
  labelEn: label,
  labelAr: null,
  instructionEn: null,
  instructionAr: null,
  showNameOnKiosk: false,
  target,
});

export const named = (phone = PHONE) => ({
  entryKind: 'named_contact',
  participantId: who('manager').participantId,
  contactName: 'Sami Noor',
  phone,
  phoneBasis: 'site_issued',
});

/** One host, a project with every party on it, and one company of another project. */
export async function startSite(): Promise<void> {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  for (const [id, code] of [
    [PROJECT, 'TWR'],
    [OTHER_PROJECT, 'VIL'],
  ]) {
    await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, $3, $3)`, [
      id,
      TENANT,
      code,
    ]);
  }
  await run(
    `insert into staff_role (id, tenant_id, code, name_en, name_ar, department_code, tier,
       party_types, sort_order, origin, catalogue_version)
     values ($1, $2, 'hse_manager', 'HSE manager', 'مدير السلامة', 'management', 'management',
       '{main_contractor}', 1, 'system', 1)`,
    [ROLE, TENANT],
  );
  for (const [name, partyType, role] of PARTIES) {
    people.set(name, await company(PROJECT, partyType, role));
  }
  people.set('outsider', await company(OTHER_PROJECT, 'main_contractor', 'project_manager'));
  app = await startAuthApp({}, undefined, database);
}

export async function stopSite(): Promise<void> {
  await closeAuthApps();
  await fixture.stop();
}
