/**
 * Photos and files of a material inspection (M07-3b), with real sessions. They follow the rules of
 * a work inspection's files, behind the material permissions and under their own record type: the
 * two kinds never reach each other's files.
 */
import { inspectionDetailSchema, type InspectionDetail } from '@pm/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inspectionReadersOnActivationConsumer } from '../src/modules/quality/inspections/readers-on-activation.consumer.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import type { Database } from '../src/platform/database/database.js';
import { systemClock } from '../src/platform/events/clock.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import { InMemoryObjectStorage, ObjectStorage } from '../src/platform/storage/index.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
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
const ITEMS = ['brand_matches', 'model_matches', 'batch_matches', 'no_damage', 'papers'];

const BYTES = new Uint8Array(64).fill(7);
const SHA = createHash('sha256').update(BYTES).digest('hex');

const storage = new InMemoryObjectStorage();
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let engineer: Person;
let storekeeper: Person;
let inspector: Person;
let developer: Person;
let rival: Person;
let activity: string;
let place: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** One sign-in per person: signing in is rate limited. */
const sessions = new Map<string, Promise<Browser>>();
function as(person: Person): Promise<Browser> {
  let session = sessions.get(person.userId);
  if (session === undefined) {
    const browser = new Browser(app);
    session = browser.signIn(person.subject).then(() => browser);
    sessions.set(person.userId, session);
  }
  return session;
}

const unlimited = (person: Person, role: string) =>
  run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );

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
  await unlimited(person, role);
  return person;
}

async function node(table: 'wbs_nodes' | 'location_nodes', type: string, code: string) {
  const { rows } = await run(
    `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, $3, $4, $4, '/' || $4, 0, $5, $5) returning id`,
    [TENANT, PROJECT, type, code, engineer.userId],
  );
  return (rows[0] as { id: string }).id;
}

const delivery = (extra: object = {}) => ({
  noMasReason: 'Sand needs no material submittal.',
  brand: 'Al Noor',
  quantity: 12.5,
  uom: 'm3',
  damageFound: false,
  ...extra,
});

const request = (material: object = delivery()) => ({
  disciplineCode: 'civil',
  wbsNodeId: activity,
  locationNodeId: place,
  noItpReason: 'No plan point covers this delivery.',
  lang: 'en',
  material,
});

async function send(
  person: Person,
  method: 'POST' | 'PATCH' | 'PUT',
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

const get = async (person: Person, url: string) => (await as(person)).request('GET', BASE + url);

const read = async (person: Person, id: string): Promise<InspectionDetail> => {
  const response = await get(person, `/material-inspections/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return inspectionDetailSchema.strict().parse(response.json());
};

const act = async (
  person: Person,
  id: string,
  path: string,
  body: object,
  method: 'POST' | 'PUT' | 'PATCH' = 'POST',
) => {
  const { rowVersion } = await read(person, id);
  return send(person, method, `/material-inspections/${id}${path}`, body, rowVersion);
};

async function ok(response: Promise<{ statusCode: number; body: string }>, status = 200) {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
}

async function draft(material?: object, who: Person = storekeeper): Promise<string> {
  const response = await send(who, 'POST', '/material-inspections', request(material));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<InspectionDetail>().id;
}

const answers = (answer: string, changed: Record<string, string> = {}) => ({
  items: ITEMS.map((itemKey) => ({ itemKey, answer: changed[itemKey] ?? answer })),
});

async function decide(id: string, outcome: string, comment?: string) {
  const { openStep } = await read(inspector, id);
  if (openStep === null) throw new Error('No open step for the inspector.');
  const url = `/workflow/steps/${openStep.stepId}/decisions`;
  const body = { outcome, ...(comment === undefined ? {} : { comment }) };
  return send(inspector, 'POST', url, body, openStep.rowVersion);
}

const slot = (person: Person, recordType: 'wir' | 'mir', attemptId: string) =>
  send(person, 'POST', '/attachments', {
    recordType,
    recordId: attemptId,
    filename: 'delivery-note.jpg',
    contentType: 'image/jpeg',
    sizeBytes: BYTES.length,
  });

/** A slot, the bytes in storage, then the uploader confirms them. */
async function added(person: Person, attemptId: string): Promise<string> {
  const response = await slot(person, 'mir', attemptId);
  expect(response.statusCode, response.body).toBe(201);
  const { attachment } = response.json<{ attachment: { id: string } }>();
  const { rows } = await run(`select storage_key from grt_attachments where id = $1`, [
    attachment.id,
  ]);
  storage.simulateUpload((rows[0] as { storage_key: string }).storage_key, BYTES, 'image/jpeg');
  await ok(send(person, 'POST', `/attachments/${attachment.id}/complete`, { sha256: SHA }));
  return attachment.id;
}

async function files(person: Person, attemptId: string, recordType: 'wir' | 'mir' = 'mir') {
  const response = await get(person, `/attachments?recordType=${recordType}&recordId=${attemptId}`);
  return response.statusCode === 200
    ? response.json<{ items: { id: string }[] }>().items.map((item) => item.id)
    : response.statusCode;
}

const grantsOn = async (attemptId: string, reader: Person) => {
  const { rows } = await fixture.adminPool.query<{ record_type: string; grant_role: string }>(
    `select record_type, grant_role from record_party_grant
      where record_id = $1 and org_id = $2 and record_type in ('wir', 'mir')`,
    [attemptId, reader.organisationId],
  );
  return rows;
};

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

/** Delivers "this company became active" to the consumer that shares the inspection files. */
async function activated(reader: Person): Promise<void> {
  const logger = recordingLogger();
  const consumer = inspectionReadersOnActivationConsumer({
    database,
    grants: new RecordGrantService(new AuditWriter()),
    logger,
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventType: 'participant.activated.v1',
    aggregateType: 'participant',
    aggregateId: reader.participantId,
    tenantId: TENANT,
    projectId: PROJECT,
    actor: { type: 'user', id: engineer.userId },
    payload: { participant_id: reader.participantId, organisation_id: reader.organisationId },
  });
  await runConsumerDelivery(
    { database, keys: keys.verifyOnly(), clock: systemClock, logger },
    consumer,
    envelope,
  );
}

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
  storekeeper = await seatsOn(run, TENANT).colleague(PROJECT, engineer, 'storekeeper');
  await unlimited(storekeeper, 'storekeeper');
  inspector = await company('lead_consultant', 'resident_engineer');
  developer = await company('developer', 'developer_representative');
  rival = await company('enabling_contractor', 'project_manager');
  app = await startAuthApp({}, undefined, database, [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
  });
  activity = await node('wbs_nodes', 'project', 'P');
  place = await node('location_nodes', 'building', 'B1');
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the files of a material inspection', () => {
  it('belong to the storekeeper until sent, then to the two sides, and to no other company', async () => {
    const id = await draft();
    const { attemptId, actions } = await read(storekeeper, id);
    expect(actions).toContain('attach');
    const note = await added(storekeeper, attemptId);

    expect(await files(storekeeper, attemptId)).toEqual([note]);
    for (const outsider of [inspector, developer, rival]) {
      expect(await files(outsider, attemptId)).toBe(404);
    }

    await ok(act(storekeeper, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(storekeeper, id, '/submit', SLOT));
    expect(await grantsOn(attemptId, inspector)).toEqual([
      { record_type: 'mir', grant_role: 'reviewer' },
    ]);
    expect(await files(inspector, attemptId)).toEqual([note]);
    const photo = await added(inspector, attemptId);
    // What the inspector adds is theirs until the result.
    expect(await files(storekeeper, attemptId)).toEqual([note]);
    expect((await files(inspector, attemptId)) as string[]).toHaveLength(2);

    await ok(act(inspector, id, '/slots', { action: 'accept' }));
    await ok(act(inspector, id, '/checklist', answers('yes'), 'PUT'));
    await ok(decide(id, 'approved'));
    expect(await files(storekeeper, attemptId)).toEqual(expect.arrayContaining([note, photo]));
    expect(await files(rival, attemptId)).toBe(404);
  });

  it('are not reached as the files of a work inspection, nor a work inspection as these', async () => {
    const material = await read(storekeeper, await draft());
    expect(await files(storekeeper, material.attemptId, 'wir')).toBe(404);
    expect(await files(engineer, material.attemptId, 'wir')).toBe(404);
    // An id in a body answers 422, as for any record the caller cannot attach to.
    expect((await slot(engineer, 'wir', material.attemptId)).statusCode).toBe(422);

    const work = await send(engineer, 'POST', '/inspection-requests', {
      disciplineCode: 'CIVIL',
      wbsNodeId: activity,
      locationNodeId: place,
      noItpReason: 'No plan point covers this pour.',
      lang: 'en',
    });
    expect(work.statusCode, work.body).toBe(201);
    const { attemptId } = work.json<InspectionDetail>();
    expect(await files(engineer, attemptId, 'wir')).toEqual([]);
    expect(await files(engineer, attemptId)).toBe(404);
    // An id in a body answers 422, as for any record the caller cannot attach to.
    expect((await slot(engineer, 'mir', attemptId)).statusCode).toBe(422);
  });

  it('get a set of their own for each attempt', async () => {
    const id = await draft();
    await ok(act(storekeeper, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(storekeeper, id, '/submit', SLOT));
    await ok(act(inspector, id, '/slots', { action: 'accept' }));
    await ok(act(inspector, id, '/checklist', answers('yes'), 'PUT'));
    await ok(decide(id, 'revise_and_resubmit', 'Papers missing.'));
    await ok(act(storekeeper, id, '/attempts', {}));

    const { attemptId } = await read(storekeeper, id);
    const papers = await added(storekeeper, attemptId);

    expect(await files(storekeeper, attemptId)).toEqual([papers]);
    expect(await files(inspector, attemptId)).toBe(404);
  });

  it('are shared with a consultant that becomes active after the send', async () => {
    const id = await draft();
    const { attemptId } = await read(storekeeper, id);
    await added(storekeeper, attemptId);
    await ok(act(storekeeper, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(storekeeper, id, '/submit', SLOT));
    const late = await company('supervision_consultant', 'resident_engineer');
    expect(await grantsOn(attemptId, late)).toEqual([]);

    await activated(late);

    expect(await grantsOn(attemptId, late)).toEqual([{ record_type: 'mir', grant_role: 'copy' }]);
    expect((await files(late, attemptId)) as string[]).toHaveLength(1);
  });
});
