/** The controlled print of a drawing for signed-in people: real session, tables and row security. */
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { documentCanonicalCopyRequestedV1 } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { storedKeyFor } from '../../src/modules/attachments/attachment.storage.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { PRINT_COMPOSITOR } from '../../src/modules/document-control/register/print-compositor.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { Database } from '../../src/platform/database/database.js';
import {
  createOverlayCompositor,
  type PrintCompositor,
} from '../../src/platform/documents/overlay/sandbox.js';
import { canonicalCopyConsumer } from '../../src/platform/documents/jobs/canonical-copy.consumer.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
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
import { seenText } from '../support/overlay-fixtures.js';
import { type Person, seatsOn } from '../support/seats.js';

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let database: Database;
let people: ReturnType<typeof seatsOn>;
const storage = new InMemoryObjectStorage();
/** What each printed copy's QR code says, in the order printed. */
const coded: string[] = [];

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
  const party = role.startsWith('consultant')
    ? 'lead_consultant'
    : role.startsWith('developer')
      ? 'developer'
      : 'main_contractor';
  await run('update participants set party_type = $2 where id = $1', [person.participantId, party]);
  await run('update organisations set party_types = array[$2] where id = $1', [
    person.organisationId,
    party,
  ]);
  // A role limited by area sees nothing until it is given one.
  await run(
    `update project_member_roles set abac_conditions = '{"locations": "all"}' where project_member_id in
       (select id from project_members where participant_id = $1)`,
    [person.participantId],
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

const print = (who: SignedIn, at: string) => who.browser.request('GET', `${at}/print`);

async function sheet(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const page = document.addPage([842, 595]);
  const frame = { x: 57, y: 100, width: 720, height: 460 };
  page.drawRectangle({ ...frame, borderColor: rgb(0, 0, 0), borderWidth: 1 });
  return document.save();
}

/** What the worker leaves behind for a revision's file: the job and the copy beside it. */
async function makeCopy(author: SignedIn, revisionId: string, uploadId: string): Promise<void> {
  const bytes = await sheet();
  const id = randomUUID();
  const sha = createHash('sha256').update(bytes).digest('hex');
  const owner = { tenantId: TENANT, projectId: PROJECT, protectedFor: revisionId };
  const key = storedKeyFor(owner, id);
  await storage.put({ key, contentType: 'application/pdf', body: bytes });
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.system_writer', 'file_generator', true)`);
    const { organisationId, userId } = author.person;
    await client.query(
      `insert into grt_document_jobs (id, tenant_id, project_id, record_type, record_id,
         attachment_id, requested_org_id, source_sha256)
       select $1, tenant_id, project_id, record_type, record_id, id, uploaded_org_id, sha256
       from grt_attachments where id = $2`,
      [id, uploadId],
    );
    await client.query(
      `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
         uploaded_org_id, origin, status, original_filename, declared_content_type, size_bytes,
         sha256, storage_key)
       values ($1, $2, $3, 'drawing_revision', $4, $5, $6, 'generated', 'clean', 'sheet.pdf',
         'application/pdf', $7, $8, $9)`,
      [id, TENANT, PROJECT, revisionId, userId, organisationId, bytes.length, sha, key],
    );
    await client.query(
      `update grt_document_jobs set status = 'succeeded', result_attachment_id = $1,
         result_sha256 = $2, hidden_layers = 0, omitted_marks = 0 where id = $1`,
      [id, sha],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
}

interface Issued {
  readonly drawingId: string;
  readonly revisionId: string;
  readonly uploadId: string;
  readonly at: string;
}

/** A shop drawing with a scanned file, shared with `reviewer` and, unless told not, published. */
async function issued(
  author: SignedIn,
  reviewer: SignedIn,
  options: { publish?: boolean; copy?: boolean; drawingId?: string; sha256?: string } = {},
): Promise<Issued> {
  let { drawingId } = options;
  if (drawingId === undefined) {
    const body = { titleEn: 'Plan', disciplineCode: 'ARC', drawingType: 'shop_drawing' };
    const drawing = await post(author, base, body);
    expect(drawing.statusCode, drawing.body).toBe(201);
    drawingId = drawing.json<{ id: string }>().id;
  }
  const created = await post(author, `${base}/${drawingId}/revisions`, { reasonForIssue: 'Issue' });
  expect(created.statusCode, created.body).toBe(201);
  const revisionId = created.json<{ id: string }>().id;
  const at = `${base}/${drawingId}/revisions/${revisionId}`;
  const uploadId = await storeDrawingFile(fixture.adminPool, {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: author.person.userId,
    orgId: author.person.organisationId,
    revisionId,
    ...(options.sha256 === undefined ? {} : { sha256: options.sha256 }),
  });
  const shared = await post(
    author,
    `${at}/share`,
    { recipientOrgIds: [reviewer.person.organisationId] },
    { 'if-match': '"1"' },
  );
  expect(shared.statusCode, shared.body).toBe(200);
  if (options.publish !== false) await publish(author, drawingId, revisionId);
  if (options.copy !== false) await makeCopy(author, revisionId, uploadId);
  return { drawingId, revisionId, uploadId, at };
}

/** Publishing a shop drawing waits for the submittals module, so the service is told it approved. */
async function publish(author: SignedIn, drawingId: string, revisionId: string) {
  const audit = new AuditWriter();
  const service = new DrawingService(
    database,
    new NumberingService(createCapturingLogger().logger),
    new RecordGrantService(audit),
    audit,
    new RecordFileLinks(storage, 60),
    { isApproved: () => Promise.resolve(true) },
  );
  const { userId, organisationId: orgId } = author.person;
  const caller = { tenantId: TENANT, projectId: PROJECT, userId, orgId };
  await service.move(caller, drawingId, revisionId, 'publish', 2, {});
}

/** Runs the worker's copy job as the relay would deliver it; only the compositor stands in. */
async function makeCopyAsTheWorker(attachmentId: string) {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const { rows } = await run(
    `select id, requested_org_id from grt_document_jobs where attachment_id = $1`,
    [attachmentId],
  );
  const job = rows[0] as { id: string; requested_org_id: string };
  const canonical = await sheet();
  const consumer = canonicalCopyConsumer({
    compositor: {
      canonicalize: () =>
        Promise.resolve({ canonical, hiddenLayers: 0, omittedMarks: 0, pageCount: 1 }),
    },
    storage,
    maxSourceBytes: 1024,
  });
  const payload = { job_id: job.id, attachment_id: attachmentId, org_id: job.requested_org_id };
  const envelope = await signEnvelope(
    {
      eventId: randomUUID(),
      eventType: documentCanonicalCopyRequestedV1.type,
      consumer: consumer.name,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: 'document_job',
      aggregateId: job.id,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-copy',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: job.requested_org_id },
      rulePackVersion: null,
      payload,
    },
    keys,
  );
  const log = createCapturingLogger().logger;
  return runConsumerDelivery(
    { database, keys, clock: systemClock, logger: log },
    consumer,
    envelope,
  );
}

const printed = async (revisionId: string) =>
  (
    await run(
      `select actor_id, after_hash from audit_event
       where tenant_id = $1 and action = 'drawing.printed' and record_id = $2`,
      [TENANT, revisionId],
    )
  ).rows as { actor_id: string; after_hash: string | null }[];

const words = async (bytes: Buffer) =>
  (await seenText(new Uint8Array(bytes))).map((seen) => seen.text).join(' ');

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
  const compositor = createOverlayCompositor({ entry: await buildCompositor('print-routes') });
  app = await startAuthApp({}, undefined, database, [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
    builder.overrideProvider(PRINT_COMPOSITOR).useValue({
      printCopy: (request: Parameters<typeof compositor.printCopy>[0]) => {
        coded.push(request.mark.qrText);
        return compositor.printCopy(request);
      },
    } satisfies PrintCompositor);
  });
}, 300_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('printing a published drawing', () => {
  it('gives a marked PDF and records who took it', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, revisionId } = await issued(author, reviewer);

    const answer = await print(reviewer, at);

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.headers['content-type']).toBe('application/pdf');
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['x-pm-print-strip-pages']).toBe('0');
    expect(answer.headers['x-pm-print-sheet-mm']).toBe('297x210');
    const text = await words(answer.rawPayload);
    expect(text).toContain('UNCONTROLLED WHEN PRINTED');
    expect(text).toContain('Rev P01');
    expect(text).toContain('Current when printed');
    const rows = await printed(revisionId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actor_id).toBe(reviewer.person.userId);
    expect(rows[0]?.after_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('marks a revision that was superseded', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const first = await issued(author, reviewer);
    await issued(author, reviewer, { drawingId: first.drawingId });

    const answer = await print(reviewer, first.at);

    expect(answer.statusCode, answer.body).toBe(200);
    expect(await words(answer.rawPayload)).toContain('SUPERSEDED BY P02');
  });

  it('refuses a company that was not given the revision, and records nothing', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, revisionId } = await issued(author, reviewer);
    const later = await signedIn();

    const answer = await print(later, at);

    expect(answer.statusCode, answer.body).toBe(404);
    expect(await printed(revisionId)).toEqual([]);
  });

  it('refuses a person who has lost the seat that let them', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, revisionId } = await issued(author, reviewer);
    expect((await print(reviewer, at)).statusCode).toBe(200);
    await run(
      `delete from project_member_roles where project_member_id in
      (select id from project_members where participant_id = $1)`,
      [reviewer.person.participantId],
    );

    const answer = await print(reviewer, at);

    expect([403, 404]).toContain(answer.statusCode);
    expect(await printed(revisionId)).toHaveLength(1);
  });

  it('refuses a role that may look and not take a copy', async () => {
    const author = await signedIn();
    const foreman = await signedIn('foreman');
    const { at, revisionId } = await issued(author, foreman);

    const answer = await print(foreman, at);

    expect(answer.statusCode, answer.body).toBe(403);
    expect(await printed(revisionId)).toEqual([]);
  });

  it('records the copy a suspended company takes in the chain of sign-ins too', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, revisionId } = await issued(author, reviewer);
    await run(`update participants set status = 'suspended' where id = $1`, [
      reviewer.person.participantId,
    ]);

    const answer = await print(reviewer, at);

    expect(answer.statusCode, answer.body).toBe(200);
    const { rows } = await run(
      `select 1 from audit_event where tenant_id = $1 and action = 'auth.suspended.read'
       and record_id = $2`,
      [TENANT, revisionId],
    );
    expect(rows).toHaveLength(1);
  });

  it('refuses a revision that is not issued', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at } = await issued(author, reviewer, { publish: false });

    const answer = await print(author, at);

    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json()).toMatchObject({ code: 'REVISION_STATE_INVALID' });
  });

  it('prints a drawing from before copies once the worker has made the one asked for', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const source = new TextEncoder().encode('%PDF upload');
    const sha256 = createHash('sha256').update(source).digest('hex');
    const { at, uploadId } = await issued(author, reviewer, { copy: false, sha256 });
    // The bytes the worker reads.
    const { rows } = await run(`select storage_key from grt_attachments where id = $1`, [uploadId]);
    const { storage_key: key } = rows[0] as { storage_key: string };
    await storage.put({ key, contentType: 'application/pdf', body: source });
    expect((await print(author, at)).statusCode).toBe(409);

    await makeCopyAsTheWorker(uploadId);
    const answer = await print(reviewer, at);

    expect(answer.statusCode, answer.body).toBe(200);
  });

  it('asks for the missing print copy when the issuing company prints, and only then', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, uploadId } = await issued(author, reviewer, { copy: false });
    const jobs = async () =>
      (await run(`select 1 from grt_document_jobs where attachment_id = $1`, [uploadId])).rowCount;

    const theirs = await print(reviewer, at);
    expect(theirs.statusCode, theirs.body).toBe(422);
    expect(theirs.json()).toMatchObject({ code: 'DRAWING_PRINT_UNAVAILABLE' });
    expect(await jobs()).toBe(0);

    const own = await print(author, at);
    expect(own.statusCode, own.body).toBe(409);
    expect(own.json()).toMatchObject({ code: 'DRAWING_PRINT_NOT_READY' });
    expect(await jobs()).toBe(1);
  });
});

/** Prints as `who` and returns the code on that copy, as a phone would read it. */
async function codeOnPrint(who: SignedIn, at: string): Promise<string> {
  const answer = await print(who, at);
  expect(answer.statusCode, answer.body).toBe(200);
  const address = coded.at(-1) ?? '';
  expect(address).toMatch(new RegExp(`^${ORIGIN}/q/[A-Za-z0-9_-]{22}$`));
  return address.slice(address.lastIndexOf('/') + 1);
}

const scan = (who: SignedIn, token: string) => post(who, '/api/v1/me/drawing-scans', { token });

const scanned = async (revisionId: string) =>
  (
    await run(
      `select actor_id from audit_event
       where tenant_id = $1 and action = 'qr.scanned' and record_id = $2`,
      [TENANT, revisionId],
    )
  ).rows as { actor_id: string }[];

const unknownCode = 'A'.repeat(22);

describe('the code on a printed copy', () => {
  it('names nothing: no project, drawing or revision, and a new one on every print', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, drawingId, revisionId } = await issued(author, reviewer);

    const first = await codeOnPrint(reviewer, at);
    const second = await codeOnPrint(reviewer, at);

    expect(second).not.toBe(first);
    for (const id of [PROJECT, drawingId, revisionId]) expect(coded.at(-1)).not.toContain(id);
    // Only its hash is kept.
    const { rows } = await run(
      'select token_hash from drawing_scan_tokens where revision_id = $1',
      [revisionId],
    );
    expect(rows.map((row) => (row as { token_hash: string }).token_hash).sort()).toEqual(
      [first, second].map((token) => createHash('sha256').update(token).digest('hex')).sort(),
    );
  });

  it.each([
    'contractor_document_controller',
    'consultant_document_controller',
    'developer_representative',
    'foreman',
  ])('opens the revision for a %s who may view it, and logs the scan', async (role) => {
    const author = await signedIn();
    const reader = await signedIn(role);
    const { at, drawingId, revisionId } = await issued(author, reader);
    const token = await codeOnPrint(author, at);

    const answer = await scan(reader, token);

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json()).toEqual({ projectId: PROJECT, drawingId, revisionId });
    expect(await scanned(revisionId)).toEqual([{ actor_id: reader.person.userId }]);
  });

  it('on an old print still opens that revision, which the drawing shows as superseded', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const first = await issued(author, reviewer);
    const token = await codeOnPrint(reviewer, first.at);
    await issued(author, reviewer, { drawingId: first.drawingId });

    const answer = await scan(reviewer, token);

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json()).toMatchObject({ revisionId: first.revisionId });
    const drawing = await reviewer.browser.request('GET', `${base}/${first.drawingId}`);
    expect(
      drawing
        .json<{ revisions: { id: string; container: string }[] }>()
        .revisions.find((revision) => revision.id === first.revisionId),
    ).toMatchObject({ container: 'archived' });
  });

  it('says the same to a company without the revision as to a code nobody has', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, revisionId } = await issued(author, reviewer);
    const token = await codeOnPrint(reviewer, at);
    const later = await signedIn();

    const answers = [
      await scan(later, token),
      await scan(later, unknownCode),
      await scan(reviewer, 'not a code'),
    ];

    const said = answers.map((answer) => {
      const { requestId: _requestId, ...problem } = answer.json<Record<string, unknown>>();
      return { status: answer.statusCode, ...problem };
    });
    expect(said[0]).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(said[1]).toEqual(said[0]);
    expect(said[2]).toEqual(said[0]);
    expect(await scanned(revisionId)).toEqual([]);
  });

  /** Whether the register itself shows this person the revision: the scan must say the same. */
  async function listedFor(who: SignedIn, drawingId: string, revisionId: string) {
    const answer = await who.browser.request('GET', `${base}/${drawingId}`);
    return (
      answer.statusCode === 200 &&
      answer.json<{ revisions: { id: string }[] }>().revisions.some(({ id }) => id === revisionId)
    );
  }

  const limitTo = (who: SignedIn, conditions: string) =>
    run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where participant_id = $1)`,
      [who.person.participantId, conditions],
    );

  it.each([
    ['a role with no limit', () => Promise.resolve(), true],
    [
      'a role limited to another trade than the drawing',
      (who: SignedIn) => limitTo(who, '{"disciplines": ["MEP"], "locations": "all"}'),
      true,
    ],
    [
      'a role limited to an area',
      async (who: SignedIn) => {
        const area = randomUUID();
        await run(
          `insert into location_nodes (id, tenant_id, project_id, node_type, code, name_en, path,
             depth, created_by, updated_by)
           values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
          [area, TENANT, PROJECT, who.person.userId],
        );
        await limitTo(who, JSON.stringify({ disciplines: 'all', locations: [area] }));
      },
      true,
    ],
    [
      'a suspended company',
      (who: SignedIn) =>
        run(`update participants set status = 'suspended' where id = $1`, [
          who.person.participantId,
        ]),
      true,
    ],
    [
      'a company removed from the project',
      (who: SignedIn) =>
        run(`update participants set status = 'removed' where id = $1`, [who.person.participantId]),
      false,
    ],
    [
      'a person left with no role',
      (who: SignedIn) =>
        run(
          `delete from project_member_roles where project_member_id in
             (select id from project_members where participant_id = $1)`,
          [who.person.participantId],
        ),
      false,
    ],
  ])('gives the answer of the register to %s', async (_name, change, opens) => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, drawingId, revisionId } = await issued(author, reviewer);
    const token = await codeOnPrint(reviewer, at);
    await change(reviewer);

    expect(await listedFor(reviewer, drawingId, revisionId)).toBe(opens);
    const answer = await scan(reviewer, token);
    expect(answer.statusCode === 200, answer.body).toBe(opens);
    expect(await scanned(revisionId)).toHaveLength(opens ? 1 : 0);
  });

  it('gives the answer of the register to a company that was not given the revision', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, drawingId, revisionId } = await issued(author, reviewer);
    const token = await codeOnPrint(reviewer, at);
    const later = await signedIn();

    expect(await listedFor(later, drawingId, revisionId)).toBe(false);
    expect((await scan(later, token)).statusCode).toBe(404);
  });

  it('opens nothing for a role that may scan codes and may not see drawings', async () => {
    const author = await signedIn();
    const officer = await signedIn('hse_officer');
    // The officer's company holds the revision, so only the role stands in the way.
    const { at, revisionId } = await issued(author, officer);
    const token = await codeOnPrint(author, at);

    const answer = await scan(officer, token);

    expect(answer.statusCode, answer.body).toBe(404);
    expect(await scanned(revisionId)).toEqual([]);
  });

  it('tells a signed-out phone nothing', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at } = await issued(author, reviewer);
    const token = await codeOnPrint(reviewer, at);

    const answer = await post(
      { person: reviewer.person, browser: new Browser(app) },
      '/api/v1/me/drawing-scans',
      { token },
    );

    expect(answer.statusCode, answer.body).toBe(401);
    expect(answer.body).not.toContain(PROJECT);
  });

  it('is not kept when the print is not recorded', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, revisionId } = await issued(author, reviewer);
    const later = await signedIn();

    expect((await print(later, at)).statusCode).toBe(404);

    const { rowCount } = await run('select 1 from drawing_scan_tokens where revision_id = $1', [
      revisionId,
    ]);
    expect(rowCount).toBe(0);
  });
});
