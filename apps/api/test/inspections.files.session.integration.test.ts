/**
 * Photos and files of a work inspection request, with real sessions: the contractor adds them to a
 * draft, the inspecting consultant to its result, nobody else writes, and a file of an attempt
 * that was not sent is read by its writer only.
 */
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { InMemoryObjectStorage, ObjectStorage } from '../src/platform/storage/index.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const SLOT = { startsAt: '2099-01-05T06:00:00.000Z', endsAt: '2099-01-05T07:00:00.000Z' };
const BYTES = new Uint8Array(64).fill(7);
const SHA = createHash('sha256').update(BYTES).digest('hex');

const storage = new InMemoryObjectStorage();
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let engineer: Person;
let inspector: Person;
let supervisor: Person;
let developer: Person;
let rival: Person;
let activity: string;
let place: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function company(partyType: string, role: string): Promise<Person> {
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

async function as(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

async function write(
  person: Person,
  method: 'POST' | 'PUT',
  url: string,
  body: object,
  version?: number,
) {
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    'idempotency-key': `"${randomUUID()}"`,
    ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
  };
  return (await as(person)).request(method, `${BASE}${url}`, headers, undefined, body);
}

const get = async (person: Person, url: string) =>
  (await as(person)).request('GET', `${BASE}${url}`);

interface Detail {
  id: string;
  attemptId: string;
  rowVersion: number;
  openStep: { stepId: string; rowVersion: number } | null;
}

async function read(person: Person, id: string): Promise<Detail> {
  const response = await get(person, `/inspection-requests/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Detail>();
}

async function act(
  person: Person,
  id: string,
  path: string,
  body: object = {},
  method: 'POST' | 'PUT' = 'POST',
) {
  const { rowVersion } = await read(person, id);
  const response = await write(
    person,
    method,
    `/inspection-requests/${id}${path}`,
    body,
    rowVersion,
  );
  expect(response.statusCode, response.body).toBe(200);
}

const yes = {
  items: ['approved_drawings', 'approved_materials', 'area_ready'].map((itemKey) => ({
    itemKey,
    answer: 'yes',
  })),
};

async function draft(): Promise<{ id: string; attemptId: string }> {
  const response = await write(engineer, 'POST', '/inspection-requests', {
    disciplineCode: 'CIVIL',
    wbsNodeId: activity,
    locationNodeId: place,
    noItpReason: 'No plan point covers this pour.',
    lang: 'en',
  });
  expect(response.statusCode, response.body).toBe(201);
  const detail = response.json<Detail>();
  await act(engineer, detail.id, '/checklist', yes, 'PUT');
  return detail;
}

const slot = (person: Person, attemptId: string) =>
  write(person, 'POST', '/attachments', {
    recordType: 'wir',
    recordId: attemptId,
    filename: 'pour.jpg',
    contentType: 'image/jpeg',
    sizeBytes: BYTES.length,
  });

/** The bytes arrive in storage, then the uploader confirms them. */
async function confirm(person: Person, attachmentId: string) {
  const { rows } = await run(`select storage_key from grt_attachments where id = $1`, [
    attachmentId,
  ]);
  storage.simulateUpload((rows[0] as { storage_key: string }).storage_key, BYTES, 'image/jpeg');
  return write(person, 'POST', `/attachments/${attachmentId}/complete`, { sha256: SHA });
}

async function added(person: Person, attemptId: string): Promise<string> {
  const response = await slot(person, attemptId);
  expect(response.statusCode, response.body).toBe(201);
  const { attachment } = response.json<{ attachment: { id: string } }>();
  const done = await confirm(person, attachment.id);
  expect(done.statusCode, done.body).toBeLessThan(300);
  return attachment.id;
}

const fileStatus = async (person: Person, fileId: string) =>
  (await get(person, `/attachments/${fileId}`)).statusCode;

async function files(person: Person, attemptId: string) {
  const response = await get(person, `/attachments?recordType=wir&recordId=${attemptId}`);
  return response.statusCode === 200
    ? response.json<{ items: { id: string }[] }>().items.map((item) => item.id)
    : response.statusCode;
}

async function refused(person: Person, attemptId: string, status: number, code?: string) {
  const response = await slot(person, attemptId);
  expect(response.statusCode, response.body).toBe(status);
  if (code !== undefined) expect(response.json<{ code: string }>().code).toBe(code);
}

async function decide(id: string, outcome: string) {
  const { openStep } = await read(inspector, id);
  if (openStep === null) throw new Error('No open step for the inspector.');
  const response = await write(
    inspector,
    'POST',
    `/workflow/steps/${openStep.stepId}/decisions`,
    { outcome, comment: 'See the photos.' },
    openStep.rowVersion,
  );
  expect(response.statusCode, response.body).toBe(200);
}

const CLOSED = 'ATTACHMENT_RECORD_CLOSED';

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
  engineer = await company('main_contractor', 'project_manager');
  inspector = await company('lead_consultant', 'resident_engineer');
  supervisor = await company('supervision_consultant', 'resident_engineer');
  developer = await company('developer', 'developer_representative');
  rival = await company('enabling_contractor', 'project_manager');
  app = await startAuthApp({}, undefined, database, [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
  });
  const node = async (table: string, type: string) => {
    const { rows } = await run(
      `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
         created_by, updated_by)
       values ($1, $2, $3, 'N', 'N', '/N', 0, $4, $4) returning id`,
      [TENANT, PROJECT, type, engineer.userId],
    );
    return (rows[0] as { id: string }).id;
  };
  activity = await node('wbs_nodes', 'project');
  place = await node('location_nodes', 'building');
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the files of a work inspection', () => {
  it('are the contractor’s alone while the request is a draft, and freeze with the send', async () => {
    const { id, attemptId } = await draft();
    const photo = await added(engineer, attemptId);
    expect(await files(engineer, attemptId)).toEqual([photo]);
    for (const person of [inspector, supervisor, developer, rival]) {
      expect(await files(person, attemptId)).toBe(404);
      expect(await fileStatus(person, photo)).toBe(404);
      await refused(person, attemptId, 422, 'REFERENCE_INVALID');
    }

    // A slot taken on the draft is not confirmed after the send.
    const late = await slot(engineer, attemptId);
    expect(late.statusCode, late.body).toBe(201);
    await act(engineer, id, '/submit', SLOT);
    const confirmed = await confirm(
      engineer,
      late.json<{ attachment: { id: string } }>().attachment.id,
    );
    expect(confirmed.json<{ code: string }>().code).toBe(CLOSED);
    await refused(engineer, attemptId, 422, CLOSED);

    for (const person of [engineer, inspector, supervisor]) {
      expect(await files(person, attemptId)).toContain(photo);
      expect(await fileStatus(person, photo)).toBe(200);
    }
    for (const person of [developer, rival]) {
      expect(await files(person, attemptId)).toBe(404);
      expect(await fileStatus(person, photo)).toBe(404);
    }
  });

  it('take the inspecting consultant’s as a guest, and freeze with the result', async () => {
    const { id, attemptId } = await draft();
    await act(engineer, id, '/submit', SLOT);
    await refused(supervisor, attemptId, 403);
    await act(inspector, id, '/slots', { action: 'accept' });
    const finding = await added(inspector, attemptId);
    // The inspector's own until the result is recorded, as the checklist answers are.
    expect(await fileStatus(inspector, finding)).toBe(200);
    for (const person of [engineer, supervisor]) {
      expect(await fileStatus(person, finding)).toBe(404);
      // Not by name either: a name such as "honeycombing.jpg" would tell the finding early.
      expect(await files(person, attemptId)).toEqual([]);
    }
    expect(await files(inspector, attemptId)).toEqual([finding]);
    await decide(id, 'rejected');
    for (const person of [engineer, supervisor]) {
      expect(await fileStatus(person, finding)).toBe(200);
      expect(await files(person, attemptId)).toEqual([finding]);
    }
    await refused(inspector, attemptId, 422, CLOSED);
    await refused(engineer, attemptId, 422, CLOSED);
  });

  it('of a redraft are read by the contractor only, and the earlier ones stay', async () => {
    const { id, attemptId } = await draft();
    const first = await added(engineer, attemptId);
    await act(engineer, id, '/submit', SLOT);
    await decide(id, 'revise_and_resubmit');
    await act(engineer, id, '/attempts');
    const next = (await read(engineer, id)).attemptId;
    expect(next).not.toBe(attemptId);
    await refused(engineer, attemptId, 422, CLOSED);
    const second = await added(engineer, next);
    for (const person of [inspector, supervisor, developer]) {
      expect(await files(person, next)).toBe(404);
      expect(await fileStatus(person, second)).toBe(404);
    }
    await refused(inspector, next, 422, 'REFERENCE_INVALID');
    expect(await fileStatus(inspector, first)).toBe(200);
    await act(engineer, id, '/cancel', { reason: 'Not needed.' });
    await refused(engineer, next, 422, CLOSED);
    expect(await fileStatus(inspector, second)).toBe(404);
  });

  it('close an earlier attempt to the consultant once the next one is sent', async () => {
    const { id, attemptId } = await draft();
    await act(engineer, id, '/submit', SLOT);
    await decide(id, 'revise_and_resubmit');
    await act(engineer, id, '/attempts');
    await act(engineer, id, '/checklist', yes, 'PUT');
    await act(engineer, id, '/submit', SLOT);
    await refused(inspector, attemptId, 422, CLOSED);
    await added(inspector, (await read(engineer, id)).attemptId);
  });

  it('wait for a change of the request that is under way', async () => {
    const { id, attemptId } = await draft();
    const changing = await fixture.adminPool.connect();
    try {
      await changing.query('begin');
      await changing.query(`update inspection_requests set status = 'cancelled' where id = $1`, [
        id,
      ]);
      const slotCall = { answered: false };
      const asked = slot(engineer, attemptId).finally(() => (slotCall.answered = true));
      const waiting = async () =>
        (await run(`select 1 from pg_stat_activity where wait_event_type = 'Lock'`)).rowCount;
      while (!slotCall.answered && !(await waiting()))
        await new Promise((done) => setImmediate(done));
      await changing.query('commit');
      expect((await asked).json<{ code: string }>().code).toBe(CLOSED);
    } finally {
      changing.release();
    }
  });
});
