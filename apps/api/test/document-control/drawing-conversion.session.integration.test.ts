/** A DXF drawing for signed-in people: converted, confirmed by its company, then shared. */
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { documentDrawingConversionRequestedV1 } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { PRINT_COMPOSITOR } from '../../src/modules/document-control/register/print-compositor.js';
import type { Database } from '../../src/platform/database/database.js';
import { dxfConversionConsumer } from '../../src/platform/documents/jobs/dxf-conversion.consumer.js';
import { requestDrawingConversion } from '../../src/platform/documents/jobs/request-drawing-conversion.js';
import { createOverlayCompositor } from '../../src/platform/documents/overlay/sandbox.js';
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
import { buildCompositor } from '../support/overlay-build.js';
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

const SOURCE = new TextEncoder().encode('0\nSECTION');
const PROBLEMS = [{ kind: 'replaced-font', name: 'romans.shx', count: 1 }];

async function converted(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const page = document.addPage([842, 595]);
  const frame = { x: 57, y: 100, width: 720, height: 460 };
  page.drawRectangle({ ...frame, borderColor: rgb(0, 0, 0), borderWidth: 1 });
  return document.save();
}

/** A scanned DXF, stored, as the newest file of the revision. */
async function addDrawing(author: SignedIn, revisionId: string): Promise<string> {
  const uploadId = await storeDrawingFile(fixture.adminPool, {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: author.person.userId,
    orgId: author.person.organisationId,
    revisionId,
    contentType: 'image/vnd.dxf',
    sha256: createHash('sha256').update(SOURCE).digest('hex'),
  });
  const { rows } = await run('select storage_key from grt_attachments where id = $1', [uploadId]);
  const key = (rows[0] as { storage_key: string }).storage_key;
  await storage.put({ key, contentType: 'image/vnd.dxf', body: SOURCE });
  return uploadId;
}

interface Uploaded {
  readonly drawingId: string;
  readonly revisionId: string;
  readonly uploadId: string;
  readonly at: string;
}

/** A shop drawing whose newest file is a scanned DXF. */
async function uploaded(author: SignedIn): Promise<Uploaded> {
  const body = { titleEn: 'Plan', disciplineCode: 'ARC', drawingType: 'shop_drawing' };
  const drawing = await post(author, base, body);
  expect(drawing.statusCode, drawing.body).toBe(201);
  const drawingId = drawing.json<{ id: string }>().id;
  const created = await post(author, `${base}/${drawingId}/revisions`, { reasonForIssue: 'Issue' });
  expect(created.statusCode, created.body).toBe(201);
  const revisionId = created.json<{ id: string }>().id;
  const uploadId = await addDrawing(author, revisionId);
  return { drawingId, revisionId, uploadId, at: `${base}/${drawingId}/revisions/${revisionId}` };
}

/** What the scan does when the file passes: ask, then the worker's job as the relay delivers it. */
async function convert(author: SignedIn, file: Uploaded): Promise<void> {
  const orgId = author.person.organisationId;
  const jobId = await database.withScope(
    { tenantId: TENANT, projectId: PROJECT, partyOrgId: orgId },
    (tx) =>
      requestDrawingConversion(tx, new Outbox(), {
        projectId: PROJECT,
        recordType: 'drawing_revision',
        recordId: file.revisionId,
        attachmentId: file.uploadId,
        orgId,
        sourceSha256: createHash('sha256').update(SOURCE).digest('hex'),
      }),
  );
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const pdf = await converted();
  const consumer = dxfConversionConsumer({
    convert: () =>
      Promise.resolve({
        pdf,
        pages: [{ name: 'Layout1', widthMm: 297, heightMm: 210, scale: 'as-drawn' as const }],
        problems: PROBLEMS,
      }),
    storage,
    maxSourceBytes: 1024,
  });
  const envelope = await signEnvelope(
    {
      eventId: randomUUID(),
      eventType: documentDrawingConversionRequestedV1.type,
      consumer: consumer.name,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: 'conversion_job',
      aggregateId: jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-convert',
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

const state = (who: SignedIn, at: string) => who.browser.request('GET', `${at}/conversion`);
/** What the page does: confirms the file it was told about. */
async function confirm(who: SignedIn, at: string, fileId?: string) {
  const shown = (await state(who, at)).json<{ conversion?: { fileId: string } | null }>();
  const named = fileId ?? shown.conversion?.fileId ?? randomUUID();
  return post(who, `${at}/conversion/confirm`, { fileId: named });
}
const share = (author: SignedIn, at: string, reviewer: SignedIn) =>
  post(
    author,
    `${at}/share`,
    { recipientOrgIds: [reviewer.person.organisationId] },
    { 'if-match': '"1"' },
  );
const code = (answer: { json: () => unknown }) => (answer.json() as { code?: string }).code;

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
  const compositor = createOverlayCompositor({ entry: await buildCompositor('conversion-routes') });
  app = await startAuthApp({}, undefined, database, [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
    builder.overrideProvider(PRINT_COMPOSITOR).useValue(compositor);
  });
}, 300_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a drawing uploaded as DXF', () => {
  it('cannot be shared before its company has confirmed the PDF', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const file = await uploaded(author);

    const before = await share(author, file.at, reviewer);
    expect((await state(author, file.at)).json()).toMatchObject({
      conversion: { status: 'preparing', mayConfirm: false },
    });
    await convert(author, file);
    const unconfirmed = await share(author, file.at, reviewer);

    expect([before.statusCode, code(before)]).toEqual([422, 'DRAWING_CONVERSION_NOT_CONFIRMED']);
    expect([unconfirmed.statusCode, code(unconfirmed)]).toEqual([
      422,
      'DRAWING_CONVERSION_NOT_CONFIRMED',
    ]);
    const ready = await state(author, file.at);
    expect(ready.json()).toMatchObject({
      conversion: {
        status: 'ready',
        problems: PROBLEMS,
        fitted: false,
        confirmedAt: null,
        mayConfirm: true,
      },
    });
  });

  it('is shared, opened and printed as the confirmed PDF, marked as converted', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const file = await uploaded(author);
    await convert(author, file);

    const confirmed = await confirm(author, file.at);
    const shared = await share(author, file.at, reviewer);

    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect(shared.statusCode, shared.body).toBe(200);
    const seen = await state(reviewer, file.at);
    expect(seen.json()).toMatchObject({
      conversion: { status: 'ready', mayConfirm: false },
    });
    expect(
      seen.json<{ conversion: { confirmedAt: string | null } }>().conversion.confirmedAt,
    ).not.toBeNull();
    const opened = await reviewer.browser.request('GET', `${file.at}/file?disposition=inline`);
    expect(opened.json()).toMatchObject({
      contentType: 'application/pdf',
      filename: 'sheet.pdf',
    });
    const { rows } = await run(
      `select 1 from audit_event where tenant_id = $1 and record_id = $2
         and action = 'drawing.conversion_confirmed'`,
      [TENANT, file.revisionId],
    );
    expect(rows).toHaveLength(1);
  });

  it('is nothing to a company it was not given to, and only its own company confirms it', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const stranger = await signedIn();
    const file = await uploaded(author);
    await convert(author, file);

    expect((await state(stranger, file.at)).statusCode).toBe(404);
    expect((await confirm(stranger, file.at)).statusCode).toBe(404);
    await share(author, file.at, reviewer);
    expect((await confirm(author, file.at)).statusCode).toBe(200);
    expect((await share(author, file.at, reviewer)).statusCode).toBe(200);
    // The guard hides the write of another company's drawing before the service is asked.
    expect((await confirm(reviewer, file.at)).statusCode).toBe(404);
    const { rows } = await run(
      'select confirmed_by from grt_conversion_jobs where record_id = $1',
      [file.revisionId],
    );
    expect(rows).toEqual([{ confirmed_by: author.person.userId }]);
  });

  it('is not confirmed by a page that shows a file since replaced', async () => {
    const author = await signedIn();
    const file = await uploaded(author);
    await convert(author, file);
    // A colleague uploads a corrected drawing while the first PDF is being compared.
    const second = await addDrawing(author, file.revisionId);
    await convert(author, { ...file, uploadId: second });

    const stale = await confirm(author, file.at, file.uploadId);
    const { rows } = await run(
      'select 1 from grt_conversion_jobs where confirmed_at is not null and record_id = $1',
      [file.revisionId],
    );
    const current = await confirm(author, file.at, second);

    expect([stale.statusCode, code(stale)]).toEqual([409, 'STALE_VERSION']);
    expect(rows).toHaveLength(0);
    expect(current.statusCode, current.body).toBe(200);
  });

  it('is confirmed by no other company, also one that may see the revision', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const file = await uploaded(author);
    await convert(author, file);
    await confirm(author, file.at);
    await share(author, file.at, reviewer);

    // Past the route guard, which also refuses. Without the service's own rule this would end as
    // a wrong revision state instead.
    const asked = app.app.get(DrawingService).confirmConversion(
      {
        tenantId: TENANT,
        projectId: PROJECT,
        orgId: reviewer.person.organisationId,
        userId: reviewer.person.userId,
      },
      file.drawingId,
      file.revisionId,
      file.uploadId,
    );

    await expect(asked).rejects.toMatchObject({ status: 403 });
  });

  it('is not confirmed by a person who lost their role', async () => {
    const author = await signedIn();
    const file = await uploaded(author);
    await convert(author, file);
    await run(
      `delete from project_member_roles where project_member_id in
       (select id from project_members where participant_id = $1)`,
      [author.person.participantId],
    );

    const answer = await confirm(author, file.at);

    expect([403, 404]).toContain(answer.statusCode);
    const { rows } = await run(
      'select confirmed_by from grt_conversion_jobs where record_id = $1',
      [file.revisionId],
    );
    expect(rows).toEqual([{ confirmed_by: null }]);
  });
});
