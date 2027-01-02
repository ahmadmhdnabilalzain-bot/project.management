/** The controlled print of a drawing for signed-in people: real session, tables and row security. */
import { Outbox } from '../../src/platform/events/outbox.js';
import { createHash, randomUUID } from 'node:crypto';
import { documentCanonicalCopyRequestedV1 } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRINT_COMPOSITOR } from '../../src/modules/document-control/register/print-compositor.js';
import type { Database } from '../../src/platform/database/database.js';
import { createOverlayCompositor } from '../../src/platform/documents/overlay/sandbox.js';
import { canonicalCopyConsumer } from '../../src/platform/documents/jobs/canonical-copy.consumer.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage, ObjectStorage } from '../../src/platform/storage/index.js';
import {
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { createCapturingLogger } from '../support/capturing-logger.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { buildCompositor } from '../support/overlay-build.js';
import { seenText } from '../support/overlay-fixtures.js';
import { seatsOn } from '../support/seats.js';
import { issuedDrawings, type SignedIn } from '../support/issued-drawing.js';

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let database: Database;
let people: ReturnType<typeof seatsOn>;
const storage = new InMemoryObjectStorage();

const TENANT = randomUUID();
const PROJECT = randomUUID();
const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

const print = (who: SignedIn, at: string) => who.browser.request('GET', `${at}/print`);

const { signedIn, sheet, issued } = issuedDrawings({
  tenantId: TENANT,
  projectId: PROJECT,
  storage,
  started: () => ({ fixture, app, database, people }),
});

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
    outbox: new Outbox(),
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
    builder.overrideProvider(PRINT_COMPOSITOR).useValue(compositor);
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

  it('says on the sheet that no contract revision is published yet', async () => {
    const author = await signedIn();
    const reviewer = await signedIn();
    const { at, drawingId } = await issued(author, reviewer);
    // An IFC drawing whose published revision is a preliminary one: issued for construction, or
    // registered so before contract codes. The issue itself is the consultant's, tested apart.
    // Past the guard, which never turns a shop drawing into this one.
    const client = await fixture.adminPool.connect();
    try {
      await client.query('begin');
      await client.query('set local session_replication_role = replica');
      await client.query(
        `update drawings set drawing_type = 'ifc', revision_phase = 'contract' where id = $1`,
        [drawingId],
      );
      await client.query('commit');
    } finally {
      client.release();
    }

    const answer = await print(reviewer, at);

    expect(answer.statusCode, answer.body).toBe(200);
    const text = await words(answer.rawPayload);
    expect(text).toContain('Issued for construction, no contract revision published yet');
    expect(text).toContain('Preliminary revision');
    expect(text).not.toContain('Current when printed');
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
