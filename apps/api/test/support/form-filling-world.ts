/** The world of the form session tests: one project, four companies and the shipped forms. */
import {
  type FormSubmissionDetail,
  formChoiceListSchema,
  formSignatureChallengeResponseSchema,
  formSubmissionDetailSchema,
} from '@pm/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { SystemFormSeeder } from '../../src/modules/forms/seed/system-form-seeder.js';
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
const BASE = `/api/v1/projects/${PROJECT}`;
export const FORM = 'hse.housekeeping_weekly';

export let fixture: MigratedPostgres;
export let database: Database;
export let app: StartedAuthApp;
export let filler: Person;
export let rival: Person;
export let consultant: Person;
export let client: Person;
export let place: string;
const browsers = new Map<Person, Browser>();

export const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

export async function as(person: Person): Promise<Browser> {
  const held = browsers.get(person);
  if (held !== undefined) return held;
  const browser = new Browser(app);
  // Signed in an hour ago: signing asks to sign in again.
  await browser.signIn(person.subject, '/', Math.floor(Date.now() / 1000) - 3_600);
  browsers.set(person, browser);
  return browser;
}

export async function stepUp(person: Person, acr = 'pm-mfa'): Promise<void> {
  const browser = await as(person);
  const start = await browser.request('GET', `/api/auth/step-up?acr=${acr}&return_to=/forms`);
  expect(start.statusCode, start.body).toBe(302);
  const target = new URL(String(start.headers.location));
  const code = app.idp.issueCode({
    sub: person.subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr,
  });
  const back = await browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
  expect(back.statusCode, back.body).toBe(302);
}

export async function company(partyType: string, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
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

export async function send(
  person: Person,
  method: 'POST' | 'PUT',
  url: string,
  body: object,
  version?: number,
  key: string = randomUUID(),
) {
  const browser = await as(person);
  return browser.request(
    method,
    `${BASE}${url}`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${key}"`,
      ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
    },
    undefined,
    body,
  );
}

export const get = async (person: Person, url: string) =>
  (await as(person)).request('GET', `${BASE}${url}`);

export const read = async (person: Person, id: string): Promise<FormSubmissionDetail> => {
  const response = await get(person, `/form-submissions/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return formSubmissionDetailSchema.strict().parse(response.json());
};

export const code = (response: { json: () => unknown }): unknown =>
  (response.json() as { code?: unknown }).code;

export async function versionId(person: Person, key = FORM): Promise<string> {
  const response = await get(person, '/form-choices');
  expect(response.statusCode, response.body).toBe(200);
  const found = formChoiceListSchema.parse(response.json()).items.find((item) => item.key === key);
  if (found === undefined) throw new Error(`No ${key} among the choices.`);
  return found.versionId;
}

export const answers = (over: Record<string, unknown> = {}) => ({
  area: { lbsNodeId: place },
  inspected_on: '2026-01-05',
  walkways_clear: { value: 'yes' },
  exits_fire_points_clear: { value: 'yes' },
  extinguishers_reachable: { value: 'no', note: 'One is blocked by blocks.' },
  waste_removed: { value: 'yes' },
  flammables_stored: { value: 'yes' },
  materials_stacked: { value: 'yes' },
  cables_routed: { value: 'yes' },
  nails_removed: { value: 'yes' },
  lighting_adequate: { value: 'yes' },
  welfare_clean: { value: 'yes' },
  shade_water: { value: 'na', note: 'Winter.' },
  ...over,
});

export async function draft(
  values: object = {},
  person = filler,
  key = FORM,
): Promise<FormSubmissionDetail> {
  const response = await send(person, 'POST', '/form-submissions', {
    versionId: await versionId(person, key),
    values,
  });
  expect(response.statusCode, response.body).toBe(201);
  return formSubmissionDetailSchema.parse(response.json());
}

export const signature = (challengeId: string) => ({
  challengeId,
  localeShown: 'en',
  mark: { kind: 'none', sha256: null },
  client: {
    appVersion: '1.0.0',
    platformClass: 'phone',
    browserFamily: 'chromium',
    osFamily: 'android',
    installId: 'install-1',
    deviceTime: new Date().toISOString(),
  },
});

export async function challenge(id: string, version: number, person = filler) {
  return send(person, 'POST', `/form-submissions/${id}/signature-challenges`, {}, version);
}

/** Signs in again, is shown what is signed, and submits it. */
export async function submit(id: string, person = filler): Promise<FormSubmissionDetail> {
  await stepUp(person);
  const { rowVersion } = await read(person, id);
  const shown = await challenge(id, rowVersion, person);
  expect(shown.statusCode, shown.body).toBe(201);
  const { challengeId } = formSignatureChallengeResponseSchema.parse(shown.json());
  const response = await send(
    person,
    'POST',
    `/form-submissions/${id}/submit`,
    { signature: signature(challengeId) },
    rowVersion,
  );
  expect(response.statusCode, response.body).toBe(200);
  return formSubmissionDetailSchema.parse(response.json());
}

export async function startFormWorld(): Promise<void> {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  filler = await company('main_contractor', 'project_manager');
  rival = await company('enabling_contractor', 'project_manager');
  consultant = await company('lead_consultant', 'resident_engineer');
  client = await company('developer', 'developer_representative');
  app = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
    },
    undefined,
    database,
  );
  // The developer hosts the installation, so its forms serve every project.
  await run(`update organisations set tenant_owned = true where id = $1`, [client.organisationId]);
  await app.app.get(SystemFormSeeder).seed({ tenantId: TENANT, hostOrgId: client.organisationId });
  const { rows } = await run(
    `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, 'building', 'B1', 'Block 1', '/B1', 0, $3, $3) returning id`,
    [TENANT, PROJECT, filler.userId],
  );
  place = (rows[0] as { id: string }).id;
}

export async function stopFormWorld(): Promise<void> {
  await closeAuthApps();
  await fixture.stop();
}

/** A file on a form, as the upload pipeline leaves it: checked and clean unless asked otherwise. */
export async function attach(
  uploader: Person,
  submissionId: string,
  status: 'clean' | 'quarantined' = 'clean',
): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'form_submission', $4, $5, $6, 'a.jpg', 'image/jpeg', 2048, $7)`,
    [
      id,
      TENANT,
      PROJECT,
      submissionId,
      uploader.organisationId,
      uploader.userId,
      // Shaped as the service writes it, which reading a file by its id checks.
      `t/${TENANT}/${PROJECT}/stored/protected-${id}`,
    ],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    'a'.repeat(64),
  ]);
  if (status === 'clean') {
    await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  }
  return id;
}
