/** People, places and permits of one project, made through the API, for the permit tests. */
import { permitDetailSchema, type PermitDetail, type PtwTypeKey } from '@pm/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { storedKeyFor } from '../../src/modules/attachments/attachment.storage.js';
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
export const BASE = `/api/v1/projects/${PROJECT}`;
export const HOUR = 3_600_000;

export let fixture: MigratedPostgres;
let database: Database;
export const appDatabase = (): Database => database;
export let app: StartedAuthApp;
/** The contractor: who holds, who issues, who authorises. */
export let holder: Person;
export let issuer: Person;
export let authoriser: Person;
export let adviser: Person;
export let developer: Person;
export let rival: Person;
export let activity: string;
let places = 0;

export const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

export async function as(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

export const everywhere = (userId: string, role: string) =>
  run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [userId, role],
  );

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
  await everywhere(person.userId, role);
  return person;
}

export async function colleague(of: Person, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).colleague(PROJECT, of, role);
  await everywhere(person.userId, role);
  return person;
}

export async function node(table: 'wbs_nodes' | 'location_nodes', type: string, code: string) {
  const { rows } = await run(
    `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, $3, $4, $4, '/' || $4, 0, $5, $5) returning id`,
    [TENANT, PROJECT, type, code, holder.userId],
  );
  return (rows[0] as { id: string }).id;
}

/** A place of its own, so that one test's permits never overlap another's. */
export const newPlace = () => node('location_nodes', 'building', `B${String((places += 1))}`);

export const headersOf = (version: number | undefined, key: string) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${key}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

type Method = 'POST' | 'PATCH' | 'PUT';

export async function send(
  person: Person,
  method: Method,
  url: string,
  body: object,
  version?: number,
  key: string = randomUUID(),
) {
  const browser = await as(person);
  return browser.request(method, `${BASE}${url}`, headersOf(version, key), undefined, body);
}

export const get = async (person: Person, url: string) =>
  (await as(person)).request('GET', `${BASE}${url}`);

export async function read(person: Person, id: string): Promise<PermitDetail> {
  const response = await get(person, `/permits/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return permitDetailSchema.strict().parse(response.json());
}

export async function act(
  person: Person,
  id: string,
  path: string,
  body: object = {},
  method: Method = 'POST',
) {
  // The version is the database's: some who must be refused cannot read the permit at all.
  const { rows } = await run('select row_version from ptw_permits where id = $1', [id]);
  const version = (rows[0] as { row_version: number }).row_version;
  return send(person, method, `/permits/${id}${path}`, body, version);
}

export async function ok(response: Promise<{ statusCode: number; body: string }>, status = 200) {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
}

export async function refused(
  response: Promise<{ statusCode: number; body: string }>,
  status: number,
  code?: string,
) {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  if (code !== undefined) expect(got.body).toContain(code);
}

export interface Asked {
  readonly type?: PtwTypeKey;
  readonly place?: string;
  readonly hours?: number;
  readonly startsIn?: number;
}

export const requestBody = async ({
  type = 'hot_works',
  place,
  hours = 20,
  startsIn = 60_000,
}: Asked) => ({
  type,
  locationNodeId: place ?? (await newPlace()),
  wbsNodeId: activity,
  description: 'Welding of the stair handrail.',
  lang: 'en',
  validFrom: new Date(Date.now() + startsIn).toISOString(),
  validTo: new Date(Date.now() + startsIn + hours * HOUR).toISOString(),
});

export async function asked(options: Asked = {}): Promise<string> {
  const response = await send(holder, 'POST', '/permits', await requestBody(options));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<PermitDetail>().id;
}

/** A scanned file of the permit, as the upload flow leaves it. */
export async function file(permitId: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key)
     values ($1, $2, $3, 'ptw', $4, $5, 'plan.pdf', 'application/pdf', 10, 'clean', $6)`,
    [
      id,
      TENANT,
      PROJECT,
      permitId,
      holder.userId,
      storedKeyFor({ tenantId: TENANT, projectId: PROJECT }, id),
    ],
  );
  return id;
}

export const member = (person: Person, role: string) => ({
  userId: person.userId,
  employerOrgId: person.organisationId,
  role,
});

/** The project's gas limits, set by the host's safety role: without them a gas test fails. */
export async function gasLimits(): Promise<void> {
  const limits = [
    ['gas.oxygen.min', 19.5],
    ['gas.oxygen.max', 23.5],
    ['gas.flammable.max', 10],
    ['gas.hydrogen_sulphide.max', 5],
    ['gas.carbon_monoxide.max', 25],
    ['gas.max_age_minutes', 60],
  ].map(([key, value]) => ({ key, value, sourceNote: 'Project HSE plan, rev 2.' }));
  await ok(send(adviser, 'PUT', '/hse-limits', { limits }));
}

/** Team, files and confirmations that a hot works permit needs. */
export async function prepared(options: Asked = {}): Promise<string> {
  const id = await asked(options);
  await ok(act(holder, id, '', { files: { rams: await file(id) } }, 'PATCH'));
  await ok(act(holder, id, '/team', { members: [member(issuer, 'fire_watch')] }, 'PUT'));
  await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
  return id;
}

export const submit = (id: string) => act(holder, id, '/submit', { teamInducted: true });

export async function decide(person: Person, id: string, outcome = 'approved', comment?: string) {
  const { openStep } = await read(person, id);
  if (openStep === null) return { statusCode: 404, body: 'no open step for this person' };
  const browser = await as(person);
  return browser.request(
    'POST',
    `${BASE}/workflow/steps/${openStep.stepId}/decisions`,
    headersOf(openStep.rowVersion, randomUUID()),
    undefined,
    { outcome, ...(comment === undefined ? {} : { comment }) },
  );
}

export async function active(options: Asked = {}): Promise<string> {
  const id = await prepared(options);
  await ok(submit(id));
  await ok(decide(issuer, id));
  await ok(act(holder, id, '/accept'));
  return id;
}

/** Rewrites the past of a permit, as time would, without the database's own rules. */
export async function asTime(...statements: string[]): Promise<void> {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    for (const statement of statements) await client.query(statement);
    await client.query('commit');
  } finally {
    client.release();
  }
}

/**
 * Keeps a transaction open after its statements, so that a command sent now has to wait for the
 * locks they took. The returned function commits.
 */
export async function holding(...statements: string[]): Promise<() => Promise<void>> {
  const client = await fixture.adminPool.connect();
  await client.query('begin');
  for (const statement of statements) await client.query(statement);
  return async () => {
    try {
      await client.query('commit');
    } finally {
      client.release();
    }
  };
}

/** Resolves once a command waits for a lock; fails the test if none ever does. */
export async function aCommandWaits(): Promise<void> {
  await expect
    .poll(
      async () =>
        (await run('select count(*)::int as n from pg_locks where not granted')).rows[0] as object,
      { timeout: 5_000 },
    )
    .not.toEqual({ n: 0 });
}

// The ids come from the API, so they are safe to put into the text.
export const endNow = (id: string) =>
  asTime(`update ptw_permits set valid_from = now() - interval '9 hours',
            valid_to = now() - interval '1 second' where id = '${id}'`);

/** One database and application per test file, with the people of each party. */
export function usePermitWorld(): void {
  beforeAll(async () => {
    fixture = await startMigratedPostgres();
    database = fixture.createAppDatabase(4);
    await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
    await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
      PROJECT,
      TENANT,
    ]);
    await run(
      `insert into project_stage_transitions
         (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
          evidence_id)
       values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
         gen_random_uuid())`,
      [TENANT, PROJECT],
    );
    holder = await company('main_contractor', 'hse_officer');
    issuer = await colleague(holder, 'permit_issuer');
    authoriser = await colleague(holder, 'permit_authoriser');
    adviser = await company('lead_consultant', 'consultant_hse_adviser');
    // The consultant hosts this project: its safety role sets the gas limits.
    // The database fixes the mark when the participant is created, so it is written past that.
    await asTime(`update participants set is_host = true where id = '${adviser.participantId}'`);
    developer = await company('developer', 'developer_representative');
    rival = await company('enabling_contractor', 'hse_officer');
    // A key of this run's own, for the records that are stored sealed.
    const keys = {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
      CRYPTO_ESCROW_KEY_FILE: '',
    };
    app = await startAuthApp(keys, undefined, database);
    activity = await node('wbs_nodes', 'project', 'P');
  });

  afterAll(async () => {
    await closeAuthApps();
    await fixture.stop();
  });
}
