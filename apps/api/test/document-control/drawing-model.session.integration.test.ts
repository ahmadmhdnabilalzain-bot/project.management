/** An IFC model for signed-in people: converted by the real converter, then seen by grant only. */
import { createHash, randomUUID } from 'node:crypto';
import {
  documentModelConversionRequestedV1,
  type DrawingModelState,
  type ModelPartLink,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import { modelConversionConsumer } from '../../src/platform/documents/jobs/model-conversion.consumer.js';
import { requestModelConversion } from '../../src/platform/documents/jobs/request-model-conversion.js';
import { createIfcConverter } from '../../src/platform/documents/model/ifc-converter.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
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
async function signedIn(role = 'contractor_document_controller'): Promise<SignedIn> {
  const person = await people.seat(PROJECT);
  await run(
    `delete from project_member_roles where project_member_id in
    (select id from project_members where participant_id = $1)`,
    [person.participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key)
     select tenant_id, id, $2 from project_members where participant_id = $1`,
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

const model = (who: SignedIn, at: string) => who.browser.request('GET', `${at}/model`);
const partLink = (who: SignedIn, at: string, part: number | string) =>
  who.browser.request('GET', `${at}/model/parts/${String(part)}`);
const share = (author: SignedIn, at: string, reviewer: SignedIn) =>
  post(
    author,
    `${at}/share`,
    { recipientOrgIds: [reviewer.person.organisationId] },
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
     values ($1, $2, 'appointment', 'design', 'opening', 'Design under way', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  database = fixture.createAppDatabase(4);
  app = await startAuthApp({}, undefined, database, [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
  });
}, 300_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const prepareAgain = (who: SignedIn, at: string) => post(who, `${at}/model/prepare-again`, {});

describe('a drawing uploaded as an IFC model', () => {
  it('is prepared again at the asking of the company whose file it is, and no other', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const file = await uploaded(author);
    await convert(author, file);
    await share(author, file.at, reviewer);
    expect((await model(reviewer, file.at)).json()).toMatchObject({
      model: { status: 'ready', mayPrepareAgain: false },
    });
    expect((await model(author, file.at)).json()).toMatchObject({
      model: { mayPrepareAgain: true },
    });

    // The permission is for the company's own drawings: another company is told nothing.
    expect((await prepareAgain(reviewer, file.at)).statusCode).toBe(404);
    const asked = await prepareAgain(author, file.at);

    expect(asked.statusCode, asked.body).toBe(200);
    expect(asked.json()).toMatchObject({ model: { status: 'preparing' } });
    expect((await partLink(author, file.at, 0)).statusCode).toBe(404);
  });

  it('has nothing to prepare again for a file that is not a model', async () => {
    const author = await signedIn();
    const file = await uploaded(author, 'application/pdf');

    expect((await prepareAgain(author, file.at)).statusCode).toBe(404);
  });

  it('is being prepared, then ready with its storeys and a link for each part', async () => {
    const author = await signedIn();
    const file = await uploaded(author);

    const before = await model(author, file.at);
    expect(before.json()).toEqual({
      model: { status: 'preparing', failureCode: null, manifest: null, mayPrepareAgain: false },
    });
    await convert(author, file);

    const ready = (await model(author, file.at)).json<DrawingModelState>().model;
    expect(ready?.status).toBe('ready');
    expect(ready?.manifest?.parts.map((part) => part.storey)).toEqual(['Ground', 'Roof']);
    expect(ready).not.toHaveProperty('partKeys');
    const link = await partLink(author, file.at, 1);
    expect(link.statusCode, link.body).toBe(200);
    const { url, expiresAt } = link.json<ModelPartLink>();
    expect(url).toContain(`model-`);
    expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(60_000);
    expect((await partLink(author, file.at, 2)).statusCode).toBe(404);
    expect((await partLink(author, file.at, -1)).statusCode).toBe(400);
  });

  it('is nothing to a company until the revision is given to it', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const stranger = await signedIn();
    const file = await uploaded(author);
    await convert(author, file);

    expect((await model(reviewer, file.at)).statusCode).toBe(404);
    expect((await partLink(reviewer, file.at, 0)).statusCode).toBe(404);
    const shared = await share(author, file.at, reviewer);
    expect(shared.statusCode, shared.body).toBe(200);

    expect((await model(reviewer, file.at)).json()).toMatchObject({ model: { status: 'ready' } });
    expect((await partLink(reviewer, file.at, 0)).statusCode).toBe(200);
    expect((await model(stranger, file.at)).statusCode).toBe(404);
    expect((await partLink(stranger, file.at, 0)).statusCode).toBe(404);
  });

  it('gives the original file, with its property sets, to its own company only', async () => {
    const author = await signedIn();
    // Holds the right to save drawings, as the author does.
    const reviewer = await signedIn();
    const file = await uploaded(author);
    await convert(author, file);
    await share(author, file.at, reviewer);
    const original = (who: SignedIn, disposition: string) =>
      who.browser.request('GET', `${file.at}/file?disposition=${disposition}`);

    expect((await original(author, 'attachment')).statusCode).toBe(200);
    expect((await original(reviewer, 'attachment')).statusCode).toBe(403);
    expect((await original(reviewer, 'inline')).statusCode).toBe(403);
    // Nor by the general attachment route, which a drawing's files never use.
    const general = `/api/v1/projects/${PROJECT}/attachments/${file.uploadId}/download`;
    expect((await reviewer.browser.request('GET', general)).statusCode).toBe(404);
    expect((await model(reviewer, file.at)).statusCode).toBe(200);
  });

  it('is no model when the file is a drawing of another kind', async () => {
    const author = await signedIn();
    const file = await uploaded(author, 'application/pdf');

    expect((await model(author, file.at)).json()).toEqual({ model: null });
    expect((await partLink(author, file.at, 0)).statusCode).toBe(404);
  });

  it('is refused to somebody without the right to see drawings', async () => {
    const author = await signedIn();
    const file = await uploaded(author);
    await convert(author, file);
    const clerk = await signedIn('storekeeper');

    // Who may not see the register is not told that the drawing exists.
    expect((await model(clerk, file.at)).statusCode).toBe(404);
    expect((await partLink(clerk, file.at, 0)).statusCode).toBe(404);
  });
});
