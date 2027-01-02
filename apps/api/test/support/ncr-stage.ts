/**
 * The stage of the non-conformance report tests: one project on site, a main contractor, a lead
 * consultant, a developer, another contractor and a subcontractor on record, each acting through
 * a real session. The people are set by `openStage`.
 */
import {
  inspectionDetailSchema,
  type InspectionDetail,
  ncrDetailSchema,
  type NcrDetail,
  type NcrList,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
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
export const BASE = `/api/v1/projects/${PROJECT}`;
export const SLOT = { startsAt: '2099-01-05T06:00:00.000Z', endsAt: '2099-01-05T07:00:00.000Z' };
export const ITEMS = ['approved_drawings', 'approved_materials', 'area_ready'];

export let fixture: MigratedPostgres;
export let database: Database;
export let app: StartedAuthApp;
/** The main contractor: a project manager and a QA/QC engineer. */
export let manager: Person;
export let contractorQa: Person;
/** The lead consultant: two resident engineers. */
export let resident: Person;
export let secondResident: Person;
export let developer: Person;
export let rival: Person;
/** A subcontractor on record, without a sign-in (L-061). */
export let subcontractorOrg: string;
export let activity: string;
export let place: string;

export const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

export const unlimited = (userId: string) =>
  run(
    `update project_member_roles set
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [userId],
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
  await run(
    `update project_member_roles set role_key = $2 where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
  await unlimited(person.userId);
  return person;
}

export async function colleague(of: Person, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).colleague(PROJECT, of, role);
  await unlimited(person.userId);
  return person;
}

export async function recordOnly(partyType: string): Promise<string> {
  const organisationId = await seatsOn(run, TENANT).organisation('Sub');
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, $4, $5, 'active', 'record_only')`,
    [randomUUID(), TENANT, PROJECT, organisationId, partyType],
  );
  return organisationId;
}

export async function node(
  table: 'wbs_nodes' | 'location_nodes',
  type: string,
  code: string,
  parentId: string | null = null,
) {
  const { rows } = await run(
    `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
       parent_id, created_by, updated_by)
     values ($1, $2, $3, $4, $4, '/' || $4, $6::int, $7, $5, $5) returning id`,
    [TENANT, PROJECT, type, code, manager.userId, parentId === null ? 0 : 1, parentId],
  );
  return (rows[0] as { id: string }).id;
}

export const headersOf = (version: number | undefined, key: string) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${key}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

/** One session per person: signing in again for every request runs into the sign-in limit. */
const sessions = new Map<string, Browser>();

export async function as(person: Person): Promise<Browser> {
  const known = sessions.get(person.subject);
  if (known !== undefined) return known;
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  sessions.set(person.subject, browser);
  return browser;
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
  return browser.request(method, `${BASE}${url}`, headersOf(version, key), undefined, body);
}

export const get = async (person: Person, url: string) =>
  (await as(person)).request('GET', `${BASE}${url}`);

export async function read(person: Person, id: string): Promise<NcrDetail> {
  const response = await get(person, `/ncrs/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return ncrDetailSchema.strict().parse(response.json());
}

export const listed = async (person: Person, query = '?limit=100') =>
  (await get(person, `/ncrs${query}`)).json<NcrList>().items.map((item) => item.id);

/** An action on a report at the version its writer side reads. */
export async function act(person: Person, id: string, action: string, body: object = {}) {
  const { rows } = await run(`select row_version from ncrs where id = $1`, [id]);
  const version = (rows[0] as { row_version: number }).row_version;
  return send(person, 'POST', `/ncrs/${id}/${action}`, body, version);
}

export interface Answer {
  statusCode: number;
  body: string;
  json: () => unknown;
}

export async function ok(response: Promise<Answer>, status = 200): Promise<Answer> {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  return got;
}

export async function refused(
  response: Promise<Answer>,
  status: number,
  code?: string,
): Promise<void> {
  const got = await ok(response, status);
  if (code !== undefined) expect((got.json() as { code: string }).code).toBe(code);
}

export const fields = (extra: object = {}) => ({
  sourceKind: 'observation',
  disciplineCode: 'CIVIL',
  category: 'Concrete',
  severity: 'major',
  description: 'Honeycombing on the column face.',
  lang: 'en',
  locationNodeId: place,
  responsibleOrgId: manager.organisationId,
  causesDelay: false,
  ...extra,
});

export async function draft(writer: Person = resident, extra: object = {}): Promise<string> {
  const response = await ok(send(writer, 'POST', '/ncrs', fields(extra)), 201);
  return (response.json() as NcrDetail).id;
}

export async function issued(extra: object = {}): Promise<string> {
  const id = await draft(resident, extra);
  await ok(act(resident, id, 'issue'));
  return id;
}

export const ANSWER = {
  rootCauseCategory: 'workmanship',
  rootCauseNarrative: 'The concrete was not vibrated enough.',
  proposedDisposition: 'repair',
  correctiveAction: 'Break out and make good with approved mortar.',
  preventiveAction: 'Brief the pouring gang and watch the next pour.',
  actionDueOn: '2099-01-31',
  lang: 'en',
};

export async function proposed(extra: object = {}): Promise<string> {
  const id = await issued(extra);
  await ok(act(manager, id, 'acknowledge'));
  await ok(act(manager, id, 'response', ANSWER));
  return id;
}

export async function decide(person: Person, id: string, outcome: string, comment?: string) {
  const { openStep } = await read(person, id);
  if (openStep === null) throw new Error('No open step for this person.');
  return send(
    person,
    'POST',
    `/workflow/steps/${openStep.stepId}/decisions`,
    { outcome, ...(comment === undefined ? {} : { comment }) },
    openStep.rowVersion,
  );
}

export async function rectified(extra: object = {}): Promise<string> {
  const id = await proposed(extra);
  await ok(decide(resident, id, 'approved'));
  await ok(act(manager, id, 'rectified', { note: 'Repaired and cured.' }));
  return id;
}

/** A work inspection of the contractor, sent and scheduled. */
export async function inspection(
  locationNodeId: string = place,
  { disciplineCode = 'CIVIL', wbsNodeId = activity } = {},
): Promise<string> {
  const response = await ok(
    send(manager, 'POST', '/inspection-requests', {
      disciplineCode,
      wbsNodeId,
      locationNodeId,
      noItpReason: 'Check of the repair.',
      lang: 'en',
    }),
    201,
  );
  const { id } = response.json() as InspectionDetail;
  await ok(onInspection(manager, id, 'PUT', '/checklist', yes()));
  await ok(onInspection(manager, id, 'POST', '/submit', SLOT));
  await ok(onInspection(resident, id, 'POST', '/slots', { action: 'accept' }));
  return id;
}

export const yes = () => ({ items: ITEMS.map((itemKey) => ({ itemKey, answer: 'yes' })) });

export async function readInspection(person: Person, id: string): Promise<InspectionDetail> {
  const response = await ok(get(person, `/inspection-requests/${id}`));
  return inspectionDetailSchema.parse(response.json());
}

export async function onInspection(
  person: Person,
  id: string,
  method: 'POST' | 'PUT',
  path: string,
  body: object,
) {
  const { rowVersion } = await readInspection(person, id);
  return send(person, method, `/inspection-requests/${id}${path}`, body, rowVersion);
}

export type Outcome = 'approved' | 'approved_with_comments' | 'rejected';

export async function result(id: string, outcome: Outcome): Promise<void> {
  await ok(onInspection(resident, id, 'PUT', '/checklist', yes()));
  const { openStep } = await readInspection(resident, id);
  if (openStep === null) throw new Error('No open step on the inspection.');
  await ok(
    send(
      resident,
      'POST',
      `/workflow/steps/${openStep.stepId}/decisions`,
      { outcome, ...(outcome === 'approved' ? {} : { comment: 'The cover is short.' }) },
      openStep.rowVersion,
    ),
  );
}

/** One host, one project on site, and the companies of the story. */
export const openStage = (): Promise<void> => openStageWith({});

/** The same stage on a server with further settings, such as signing keys. */
export async function openStageWith(env: Record<string, string>): Promise<void> {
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
  manager = await company('main_contractor', 'project_manager');
  contractorQa = await colleague(manager, 'qa_qc_engineer');
  resident = await company('lead_consultant', 'resident_engineer');
  secondResident = await colleague(resident, 'resident_engineer');
  developer = await company('developer', 'developer_representative');
  rival = await company('enabling_contractor', 'project_manager');
  subcontractorOrg = await recordOnly('domestic_subcontractor');
  app = await startAuthApp(env, undefined, database);
  activity = await node('wbs_nodes', 'project', 'P');
  place = await node('location_nodes', 'building', 'B1');
}

export async function closeStage(): Promise<void> {
  await closeAuthApps();
  await fixture.stop();
}
