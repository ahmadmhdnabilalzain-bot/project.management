/** Links from model elements to records, per party, through real sessions and row security. */
import { createHash, randomUUID } from 'node:crypto';
import {
  documentModelConversionRequestedV1,
  type ModelLink,
  type ModelLinkPage,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { Database } from '../../src/platform/database/database.js';
import { modelConversionConsumer } from '../../src/platform/documents/jobs/model-conversion.consumer.js';
import { requestModelConversion } from '../../src/platform/documents/jobs/request-model-conversion.js';
import { createIfcConverter } from '../../src/platform/documents/model/ifc-converter.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage, ObjectStorage } from '../../src/platform/storage/index.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { createCapturingLogger } from '../support/capturing-logger.js';
import { storeDrawingFile } from '../support/drawing-files.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { sampleIfc } from '../support/sample-ifc.js';
import { type Person, seatsOn } from '../support/seats.js';

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let database: Database;
let people: ReturnType<typeof seatsOn>;
const storage = new InMemoryObjectStorage();

const LOCATION = randomUUID();
const TENANT = randomUUID();
const PROJECT = randomUUID();
const base = `/api/v1/projects/${PROJECT}/drawings`;
const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
const SOURCE = sampleIfc();
const SOURCE_SHA = createHash('sha256').update(SOURCE).digest('hex');

interface SignedIn {
  readonly person: Person;
  readonly browser: Browser;
}

/** A new company on the project, its person holding `role` beside the seat, signed in. */
async function signedIn(role: string, partyType: string): Promise<SignedIn> {
  const person = await people.seat(PROJECT);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `delete from project_member_roles where project_member_id in
    (select id from project_members where participant_id = $1)`,
    [person.participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     select tenant_id, id, $2, '{"disciplines":"all","locations":"all"}'
     from project_members where participant_id = $1`,
    [person.participantId, role],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

const post = (who: SignedIn, url: string, payload: object, headers: Record<string, string> = {}) =>
  who.browser.request(
    'POST',
    url,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"`, ...headers },
    undefined,
    payload,
  );

interface Uploaded {
  readonly revisionId: string;
  readonly uploadId: string;
  readonly at: string;
}

/** A shop drawing whose newest file is a scanned IFC model. */
async function uploaded(author: SignedIn, contentType = 'application/x-step'): Promise<Uploaded> {
  const body = { titleEn: 'Tower', disciplineCode: 'ARC', drawingType: 'shop_drawing' };
  const drawing = await post(author, base, body);
  expect(drawing.statusCode, drawing.body).toBe(201);
  const drawingId = drawing.json<{ id: string }>().id;
  return revisionOf(author, drawingId, contentType);
}

/** A new revision of a drawing with its scanned file. */
async function revisionOf(
  author: SignedIn,
  drawingId: string,
  contentType = 'application/x-step',
): Promise<Uploaded> {
  const created = await post(author, `${base}/${drawingId}/revisions`, { reasonForIssue: 'Issue' });
  expect(created.statusCode, created.body).toBe(201);
  const revisionId = created.json<{ id: string }>().id;
  const uploadId = await storeDrawingFile(fixture.adminPool, {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: author.person.userId,
    orgId: author.person.organisationId,
    revisionId,
    contentType,
    sha256: SOURCE_SHA,
  });
  const { rows } = await run('select storage_key from grt_attachments where id = $1', [uploadId]);
  const key = (rows[0] as { storage_key: string }).storage_key;
  await storage.put({ key, contentType, body: SOURCE });
  return { revisionId, uploadId, at: `${base}/${drawingId}/revisions/${revisionId}` };
}

/** What the scan does when the file passes: ask, then the worker's job as the relay delivers it. */
async function convert(author: SignedIn, file: Uploaded): Promise<void> {
  const orgId = author.person.organisationId;
  const jobId = await database.withScope(
    { tenantId: TENANT, projectId: PROJECT, partyOrgId: orgId },
    (tx) =>
      requestModelConversion(tx, new Outbox(), {
        projectId: PROJECT,
        recordType: 'drawing_revision',
        recordId: file.revisionId,
        attachmentId: file.uploadId,
        orgId,
        sourceSha256: SOURCE_SHA,
      }),
  );
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const consumer = modelConversionConsumer({
    convertModel: createIfcConverter(),
    storage,
    maxSourceBytes: 1024 * 1024,
  });
  const envelope = await signEnvelope(
    {
      eventId: randomUUID(),
      eventType: documentModelConversionRequestedV1.type,
      consumer: consumer.name,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: 'model_job',
      aggregateId: jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-model',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: orgId },
      rulePackVersion: null,
      payload: { job_id: jobId, attachment_id: file.uploadId, org_id: orgId },
    },
    keys,
  );
  const log = createCapturingLogger().logger;
  await runConsumerDelivery(
    { database, keys, clock: systemClock, logger: log },
    consumer,
    envelope,
  );
}

const share = (author: SignedIn, at: string, ...recipients: SignedIn[]) =>
  post(
    author,
    `${at}/share`,
    { recipientOrgIds: recipients.map((who) => who.person.organisationId) },
    { 'if-match': '"1"' },
  );

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR1')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work under way', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  database = fixture.createAppDatabase(4);
  app = await startAuthApp({}, undefined, database, [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
  });
  author = await signedIn('contractor_document_controller', 'main_contractor');
  // The main contractor's engineer: raises the blockers and links them.
  engineer = await signedIn('site_engineer', 'main_contractor');
  blocking = await signedIn('site_engineer', 'enabling_contractor');
  stranger = await signedIn('site_engineer', 'enabling_contractor');
  watcher = await signedIn('site_engineer', 'enabling_contractor');
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, sort_order,
        created_by, updated_by)
     values ($1, $2, $3, 'plot', 'PLOT', 'Plot', '/PLOT', 0, 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, engineer.person.userId],
  );
  file = await uploaded(author);
  await convert(author, file);
  const shared = await share(author, file.at, engineer, watcher);
  expect(shared.statusCode, shared.body).toBe(200);
}, 300_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const drawingIdOf = (of: Uploaded) => of.at.split('/drawings/')[1]?.split('/')[0] ?? '';

/** Another model of the author's, converted. */
async function convertedDrawing(): Promise<Uploaded> {
  const other = await uploaded(author);
  await convert(author, other);
  return other;
}

/** Publishing a shop drawing waits for a submittal, so the service is told it is approved. */
async function publish(of: Uploaded): Promise<void> {
  const audit = new AuditWriter();
  const { logger } = createCapturingLogger();
  const service = new DrawingService(
    database,
    new NumberingService(logger),
    new RecordGrantService(audit),
    audit,
    new RecordFileLinks(new InMemoryObjectStorage(), 60),
    { isApproved: () => Promise.resolve(true) },
  );
  const { userId, organisationId: orgId } = author.person;
  const caller = { tenantId: TENANT, projectId: PROJECT, userId, orgId };
  await service.move(caller, drawingIdOf(of), of.revisionId, 'publish', 2, {});
}

/** A model of its own, published, and its next revision, both given to the engineer. */
async function twoRevisions(): Promise<{ first: Uploaded; later: Uploaded }> {
  const first = await convertedDrawing();
  expect((await share(author, first.at, engineer)).statusCode).toBe(200);
  await publish(first);
  const later = await revisionOf(author, drawingIdOf(first));
  await convert(author, later);
  expect((await share(author, later.at, engineer)).statusCode).toBe(200);
  return { first, later };
}

const FLOOR = '0000000000000000000001';
const COLUMN = '0000000000000000000002';

let author: SignedIn;
let engineer: SignedIn;
let blocking: SignedIn;
let stranger: SignedIn;
/** Holds the model and may link; is no party to any blocker. */
let watcher: SignedIn;
let file: Uploaded;

const API = `/api/v1/projects/${PROJECT}`;

let blockers = 0;
/** A blocker of `by`'s company against the enabling contractor's. */
async function raise(by = engineer): Promise<string> {
  blockers += 1;
  const response = await post(by, `${API}/blockers`, {
    clientId: randomUUID(),
    blockedOrgId: by.person.organisationId,
    blockingOrgId: blocking.person.organisationId,
    reasonCategory: 'preceding_work',
    titleEn: `Scaffold ${String(blockers)}`,
    locationId: LOCATION,
    impactLevel: 'high',
    neededBy: '2099-01-01',
    source: { kind: 'manual' },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ blockerId: string }>().blockerId;
}

const link = (
  who: SignedIn,
  recordId: string,
  { at = file.at, elementId = COLUMN, recordType = 'blocker' } = {},
) => post(who, `${at}/model/links`, { elementId, recordType, recordId });

async function linked(elementId = COLUMN): Promise<ModelLink> {
  const response = await link(engineer, await raise(), { elementId });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<ModelLink>();
}

const list = (who: SignedIn, at = file.at, query = '') =>
  who.browser.request('GET', `${at}/model/links${query}`);

async function linksOf(who: SignedIn, query = '', at = file.at): Promise<ModelLink[]> {
  const response = await list(who, at, query);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<ModelLinkPage>().data;
}

const idsOf = (links: readonly ModelLink[]) => links.map((row) => row.id);

const remove = (who: SignedIn, row: ModelLink, version = row.rowVersion, of = file) =>
  who.browser.request(
    'DELETE',
    `${of.at.slice(0, of.at.indexOf('/revisions/'))}/model/links/${row.id}`,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'if-match': `"${String(version)}"` },
  );

describe('a link from an element of a model', () => {
  it('names the record for a company that may see both ends', async () => {
    const made = await linked();

    expect(made).toMatchObject({
      elementId: COLUMN,
      revisionId: file.revisionId,
      record: { type: 'blocker', closed: false },
      mayChange: true,
    });
    expect(idsOf(await linksOf(engineer))).toContain(made.id);
  });

  it('is nothing to a company that misses the record', async () => {
    const made = await linked();

    // Holds the revision and its model; is no party to the blocker.
    const shown = await linksOf(watcher);

    expect(idsOf(shown)).not.toContain(made.id);
    expect((await remove(watcher, made)).statusCode).toBe(404);
    expect(idsOf(await linksOf(engineer))).toContain(made.id);
  });

  it('is nothing to a company that misses the model', async () => {
    const made = await linked();

    // Party to the blocker; no grant on the revision.
    expect((await list(blocking)).statusCode).toBe(404);
    expect((await link(blocking, made.record.id)).statusCode).toBe(404);
    expect((await list(stranger)).statusCode).toBe(404);
    expect((await remove(blocking, made)).statusCode).toBe(404);
  });

  it('may be narrowed to one element and is paged without a trace of hidden ones', async () => {
    const first = await linked(FLOOR);
    const second = await linked(FLOOR);

    const one = await list(engineer, file.at, `?elementId=${FLOOR}&limit=1`);
    const page = one.json<ModelLinkPage>();
    const rest = await linksOf(
      engineer,
      `?elementId=${FLOOR}&limit=1&cursor=${encodeURIComponent(page.page.nextCursor ?? '')}`,
    );

    expect([...idsOf(page.data), ...idsOf(rest)].sort()).toEqual([first.id, second.id].sort());
    expect((await list(watcher, file.at, `?elementId=${FLOOR}&limit=1`)).json()).toMatchObject({
      data: [],
      page: { nextCursor: null },
    });
  });

  it('refuses a record the caller may not read exactly as one that does not exist', async () => {
    const hidden = await raise();
    const strip = (body: string) => {
      const { requestId: _r, instance: _i, ...rest } = JSON.parse(body) as Record<string, unknown>;
      return rest;
    };

    const unread = await link(watcher, hidden);
    const absent = await link(watcher, randomUUID());

    expect(unread.statusCode).toBe(422);
    expect(strip(unread.body)).toEqual(strip(absent.body));
    expect((await link(engineer, hidden, { recordType: 'nothing' })).statusCode).toBe(422);
  });

  it('is made once for an element and a record', async () => {
    const recordId = await raise();
    expect((await link(engineer, recordId)).statusCode).toBe(201);

    const again = await link(engineer, recordId);

    expect(again.statusCode).toBe(422);
    expect(again.json()).toMatchObject({ code: 'MODEL_LINK_ALREADY_MADE' });
  });

  it('takes nothing that is not an IFC id', async () => {
    const response = await link(engineer, await raise(), { elementId: 'Column 12' });

    expect(response.statusCode).toBe(400);
  });

  it('is not offered on a file that is not a model', async () => {
    const drawing = await uploaded(author, 'application/pdf');
    await share(author, drawing.at, engineer);

    expect((await list(engineer, drawing.at)).statusCode).toBe(404);
    expect((await link(engineer, await raise(), { at: drawing.at })).statusCode).toBe(404);
  });

  it('stays on a later revision and is not shown on an earlier one', async () => {
    const { first, later } = await twoRevisions();
    const onFirst = await link(engineer, await raise(), { at: first.at });
    const onLater = await link(engineer, await raise(), { at: later.at });
    expect(onLater.statusCode, onLater.body).toBe(201);
    const early = onFirst.json<ModelLink>().id;

    expect(idsOf(await linksOf(engineer, '', later.at))).toContain(early);
    expect(idsOf(await linksOf(engineer, '', first.at))).toEqual([early]);
  });

  it('is removed only by the company that made it, party to the record or not', async () => {
    const model = await convertedDrawing();
    expect((await share(author, model.at, engineer, blocking)).statusCode).toBe(200);
    const made = await link(engineer, await raise(), { at: model.at });
    const row = made.json<ModelLink>();

    // The other party to the blocker sees the link and may link, but this one is not its own.
    expect(idsOf(await linksOf(blocking, '', model.at))).toContain(row.id);
    expect((await remove(blocking, row, row.rowVersion, model)).statusCode).toBe(403);
    expect((await linksOf(blocking, '', model.at))[0]?.mayChange).toBe(false);
  });

  it('is not made by a company that reads the record and is no party to it', async () => {
    // Between two other contractors: the main contractor oversees it and may not pin it.
    const recordId = await raise(watcher);

    const response = await link(engineer, recordId);

    expect(response.statusCode, response.body).toBe(403);
    expect(response.json()).toMatchObject({
      detail: 'Your organisation may not change this link.',
    });
  });

  it('is removed by the company that made it, at the version it read', async () => {
    const made = await linked();

    expect((await remove(engineer, made, made.rowVersion + 1)).statusCode).toBe(409);
    const removed = await remove(engineer, made);

    expect(removed.statusCode, removed.body).toBe(200);
    expect(idsOf(await linksOf(engineer))).not.toContain(made.id);
    expect((await remove(engineer, made)).statusCode).toBe(404);
    // Gone from view, not from the table; the same link may be made again.
    const { rows } = await run('select removed_by from model_element_links where id = $1', [
      made.id,
    ]);
    expect(rows[0]).toEqual({ removed_by: engineer.person.userId });
    expect((await link(engineer, made.record.id)).statusCode).toBe(201);
  });

  it('leaves the record of who made and removed it without naming the record', async () => {
    const made = await linked();
    await remove(engineer, made);

    const { rows } = await run(
      `select action, actor_id from audit_event where record_id = $1 order by action`,
      [made.id],
    );

    expect(rows).toEqual([
      { action: 'model_link.created', actor_id: engineer.person.userId },
      { action: 'model_link.removed', actor_id: engineer.person.userId },
    ]);
  });

  it('is held to the company and the revision by row security itself', async () => {
    const made = await linked();
    const scope = (who: SignedIn) => ({
      tenantId: TENANT,
      projectId: PROJECT,
      partyOrgId: who.person.organisationId,
    });
    const count = (who: SignedIn) =>
      database.withScope(scope(who), async (tx) => {
        const found = await tx.execute(
          sql`select id from model_element_links where id = ${made.id}`,
        );
        return found.rows.length;
      });
    // Holds no grant on the revision, and names its own company as the owner.
    const forge = () =>
      database.withScope(scope(stranger), (tx) =>
        tx.execute(sql`insert into model_element_links
        (id, tenant_id, project_id, drawing_id, revision_id, revision_seq, element_id,
         subject_type, subject_id, owner_org_id, created_by)
        values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${drawingIdOf(file)}, ${file.revisionId},
          1, ${COLUMN}, 'blocker', ${randomUUID()}, ${stranger.person.organisationId},
          ${stranger.person.userId})`),
      );

    expect(await count(engineer)).toBe(1);
    expect(await count(stranger)).toBe(0);
    await expect(forge()).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
