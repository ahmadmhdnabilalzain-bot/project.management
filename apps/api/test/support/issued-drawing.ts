/**
 * Published drawings for signed-in people: a company with a role, a shop drawing shared and
 * published, and the canonical copy the worker would have left. Shared by the print and stamp tests.
 */
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { expect } from 'vitest';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { storedKeyFor } from '../../src/modules/attachments/attachment.storage.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { Database } from '../../src/platform/database/database.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import type { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { Browser, ORIGIN, type StartedAuthApp } from './auth-session-harness.js';
import { createCapturingLogger } from './capturing-logger.js';
import { storeDrawingFile } from './drawing-files.js';
import type { MigratedPostgres } from './migrated-postgres.js';
import type { Person, seatsOn } from './seats.js';

export interface SignedIn {
  readonly person: Person;
  readonly browser: Browser;
}

export interface Issued {
  readonly drawingId: string;
  readonly revisionId: string;
  readonly uploadId: string;
  readonly at: string;
}

export interface DrawingWorld {
  readonly tenantId: string;
  readonly projectId: string;
  readonly storage: InMemoryObjectStorage;
  /** Read when used, as they exist only once the test has started. */
  readonly started: () => {
    readonly fixture: MigratedPostgres;
    readonly app: StartedAuthApp;
    readonly database: Database;
    readonly people: ReturnType<typeof seatsOn>;
  };
  /** The one sheet of every file. */
  readonly sheet?: () => Promise<Uint8Array>;
}

async function framedSheet(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const page = document.addPage([842, 595]);
  const frame = { x: 57, y: 100, width: 720, height: 460 };
  page.drawRectangle({ ...frame, borderColor: rgb(0, 0, 0), borderWidth: 1 });
  return document.save();
}

export function issuedDrawings(world: DrawingWorld) {
  const { tenantId: TENANT, projectId: PROJECT, storage } = world;
  const sheet = world.sheet ?? framedSheet;
  const base = `/api/v1/projects/${PROJECT}/drawings`;
  const run = (text: string, values: unknown[]) =>
    world.started().fixture.adminPool.query(text, values);
  /** A new company on the project, its person holding `role` beside the seat, signed in. */
  async function signedIn(
    role = 'contractor_document_controller',
    signIn: { readonly authTime?: number; readonly acr?: string } = {},
  ): Promise<SignedIn> {
    const person = await world.started().people.seat(PROJECT);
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
    const browser = new Browser(world.started().app);
    const { authTime, acr } = signIn;
    await browser.signIn(person.subject, '/', authTime, acr === undefined ? {} : { acr });
    return { person, browser };
  }

  const post = (
    who: SignedIn,
    url: string,
    payload: object,
    headers: Record<string, string> = {},
  ) =>
    who.browser.request(
      'POST',
      url,
      { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"`, ...headers },
      undefined,
      payload,
    );

  /** What the worker leaves behind for a revision's file: the job and the copy beside it. */
  async function makeCopy(author: SignedIn, revisionId: string, uploadId: string): Promise<void> {
    const bytes = await sheet();
    const id = randomUUID();
    const sha = createHash('sha256').update(bytes).digest('hex');
    const owner = { tenantId: TENANT, projectId: PROJECT, protectedFor: revisionId };
    const key = storedKeyFor(owner, id);
    await storage.put({ key, contentType: 'application/pdf', body: bytes });
    const client = await world.started().fixture.adminPool.connect();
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
    const created = await post(author, `${base}/${drawingId}/revisions`, {
      reasonForIssue: 'Issue',
    });
    expect(created.statusCode, created.body).toBe(201);
    const revisionId = created.json<{ id: string }>().id;
    const at = `${base}/${drawingId}/revisions/${revisionId}`;
    const uploadId = await storeDrawingFile(world.started().fixture.adminPool, {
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
      world.started().database,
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

  return { base, signedIn, post, sheet, issued, publish, makeCopy };
}
