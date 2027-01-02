/**
 * A project with a signed-in person of each side of the plant register, on the real application,
 * sessions, tables and row-level security; only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { PlantAssetDetail } from '@pm/contracts';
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
export const ASSETS = `${BASE}/plant-assets`;
export const CERTIFICATES = `${BASE}/plant-certificates`;

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
export let fixture: Fixture;
let app: StartedAuthApp;

export const who = {} as Record<
  | 'manager' // plant manager of the main contractor
  | 'site' // site engineer of the main contractor: reads
  | 'rival' // plant manager of an enabling contractor
  | 'second' // plant manager of a second main contractor
  | 'resident' // consultant who confirms certificates
  | 'director' // the developer: no plant permission
  | 'stranger', // of another project
  Person
>;
export let subcontractor: string;
export let place: string;
export let secondPlace: string;
const browsers = new Map<Person, Browser>();

export const database = () => fixture.createAppDatabase(2);
export const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function browserOf(person: Person): Promise<Browser> {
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
  method: 'GET' | 'POST' | 'PATCH',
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
  expect(response.json<{ code: string }>().code, response.body).toBe(code);
};

export const read = (person: Person, id: string) =>
  ok<PlantAssetDetail>(200, person, 'GET', `${ASSETS}/${id}`);

export const crane = (userOrgId: string, serialNo: string) => ({
  ownership: 'owned',
  category: 'tower_crane',
  makeModel: 'Liebherr 280',
  serialNo,
  ownerOrgId: userOrgId,
  userOrgId,
});

export const register = (person: Person, body: object) =>
  ok<PlantAssetDetail>(201, person, 'POST', ASSETS, { body });

export const examination = (serialNoOnCertificate: string, certificateNo: string) => ({
  certificateType: 'third_party_examination',
  issuingBody: 'Gulf Inspection Bureau',
  certificateNo,
  serialNoOnCertificate,
  validFrom: '2026-01-01',
  validTo: '2099-12-31',
});

/** A file of a certificate, as the upload and the scanner would leave it. */
export async function file(
  certificateId: string,
  person: Person,
  status = 'clean',
): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key)
     values ($1, $2, $3, 'plant_certificate', $4, $5, 'certificate.pdf', 'application/pdf', 1024,
       $6, $7)`,
    [
      id,
      TENANT,
      PROJECT,
      certificateId,
      person.userId,
      status,
      `t/${TENANT}/${PROJECT}/stored/${id}`,
    ],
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

async function location(person: Person, code: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', $4, $4, '/' || $4, 0, $5, $5)`,
    [id, TENANT, PROJECT, code, person.userId],
  );
  return id;
}

/** Seeds the project before the tests of a file and stops everything after them. */
export function usePlantProject(): void {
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
    who.manager = await people.seat(PROJECT);
    who.rival = await people.seat(PROJECT);
    who.second = await people.seat(PROJECT);
    who.resident = await people.seat(PROJECT);
    who.director = await people.seat(PROJECT);
    who.stranger = await people.seat(OTHER_PROJECT);
    await company(who.manager, 'main_contractor', 'plant_manager', 'Ironbark');
    // The site engineer works for the same company as the plant manager.
    who.site = await people.colleague(PROJECT, who.manager, 'site_engineer');
    await company(who.rival, 'enabling_contractor', 'plant_manager', 'Rival');
    await company(who.second, 'main_contractor', 'plant_manager', 'Second Build');
    await company(who.resident, 'lead_consultant', 'resident_engineer', 'Keystone');
    await company(who.director, 'developer', 'project_director', 'Cedar Developments');
    await run(`update organisations set tenant_owned = true where id = $1`, [
      who.director.organisationId,
    ]);
    subcontractor = await people.organisation('Pumps LLC', 'domestic_subcontractor');
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, $4, 'domestic_subcontractor', 'active', 'record_only')`,
      [randomUUID(), TENANT, PROJECT, subcontractor],
    );
    place = await location(who.manager, 'P1');
    secondPlace = await location(who.manager, 'P2');
    app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
  }, 240_000);

  afterAll(async () => {
    await closeAuthApps();
    await fixture.stop();
  });
}
