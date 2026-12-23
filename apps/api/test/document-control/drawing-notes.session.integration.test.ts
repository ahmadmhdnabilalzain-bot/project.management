import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import type { DrawingNoteLayer, DrawingNotesResponse, MarkupDocument } from '@pm/contracts';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { Database } from '../../src/platform/database/database.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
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
import { type Person, seatsOn } from '../support/seats.js';

/**
 * Notes on a drawing outside a review, for signed-in people: who reads a private layer and a shared
 * copy, on which revision one is written, and what nobody can change afterwards.
 */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let database: Database;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const base = `/api/v1/projects/${PROJECT}/drawings`;

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

interface SignedIn {
  readonly person: Person;
  readonly browser: Browser;
}

/** A new company on the project whose person is its document controller, signed in. */
async function documentController(): Promise<SignedIn> {
  const person = await people.seat(PROJECT);
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key)
     select tenant_id, id, 'contractor_document_controller' from project_members
     where participant_id = $1`,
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
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...headers,
    },
    undefined,
    payload,
  );

/** A shop drawing with its first revision in work in progress, its file uploaded and scanned. */
async function drawingWithFile(author: SignedIn) {
  const drawing = await post(author, base, {
    titleEn: 'Ground floor plan',
    disciplineCode: 'ARC',
    drawingType: 'shop_drawing',
  });
  expect(drawing.statusCode, drawing.body).toBe(201);
  const { id } = drawing.json<{ id: string }>();
  const revision = (
    await post(author, `${base}/${id}/revisions`, { reasonForIssue: 'First issue' })
  ).json<{ id: string }>();
  await storeDrawingFile(fixture.adminPool, {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: author.person.userId,
    orgId: author.person.organisationId,
    revisionId: revision.id,
  });
  return { drawingId: id, revisionId: revision.id, at: `${base}/${id}/revisions/${revision.id}` };
}

/** Publishing a shop drawing waits for the submittals module, so the service is told it approved. */
async function publish(author: SignedIn, drawingId: string, revisionId: string) {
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
  const caller = {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: author.person.userId,
    orgId: author.person.organisationId,
  };
  await service.move(caller, drawingId, revisionId, 'publish', 2, {});
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR1')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  // Drawings are design work: the stage gate keeps them closed until the project leaves appointment.
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'design', 'opening', 'Design under way', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  database = fixture.createAppDatabase(4);
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const WORDS = 'Core drill here before the slab is cast.';
const marks = (text = WORDS): MarkupDocument => ({
  schema: 1,
  annotations: [
    { page: 1, kind: 'cloud', geometry: { rect: [1000, 2000, 5000, 4000] } },
    { page: 3, kind: 'text', geometry: { rect: [1000, 8000, 90000, 12000] }, text },
  ],
});

/** A published drawing of `author` that `reader` holds. */
async function published(author: SignedIn, reader?: SignedIn) {
  const drawing = await drawingWithFile(author);
  const shared = await post(
    author,
    `${drawing.at}/share`,
    { recipientOrgIds: [(reader ?? (await documentController())).person.organisationId] },
    { 'if-match': '"1"' },
  );
  expect(shared.statusCode, shared.body).toBe(200);
  await publish(author, drawing.drawingId, drawing.revisionId);
  return { ...drawing, notes: `${drawing.at}/notes` };
}

const list = (who: SignedIn, notes: string) => who.browser.request('GET', notes);

async function read(who: SignedIn, notes: string): Promise<DrawingNotesResponse> {
  const answer = await list(who, notes);
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<DrawingNotesResponse>();
}

const change = (
  who: SignedIn,
  method: 'PUT' | 'DELETE',
  url: string,
  version: number | undefined,
  payload?: object,
) =>
  who.browser.request(
    method,
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
    },
    undefined,
    payload,
  );

const save = (who: SignedIn, notes: string, version?: number, document = marks()) =>
  change(who, 'PUT', `${notes}/me`, version, document);

async function saved(who: SignedIn, notes: string): Promise<DrawingNoteLayer> {
  const answer = await save(who, notes);
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<DrawingNoteLayer>();
}

const shareNote = (who: SignedIn, notes: string, version: number, key = randomUUID()) =>
  post(
    who,
    `${notes}/me/share`,
    {},
    { 'if-match': `"${String(version)}"`, 'idempotency-key': `"${key}"` },
  );

/** Another person of the author's company, signed in, with the given role. */
async function colleagueOf(of: SignedIn, roleKey: string): Promise<SignedIn> {
  const person = await people.colleague(PROJECT, of.person, roleKey);
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
     where project_member_id in (select id from project_members where user_id = $1)`,
    [person.userId],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

describe('a private note on a published drawing', () => {
  it('is read by the company that wrote it and by nobody else who holds the drawing', async () => {
    const author = await documentController();
    const reader = await documentController();
    const { notes, revisionId } = await published(author, reader);
    const colleague = await colleagueOf(author, 'project_manager');

    const first = await saved(author, notes);

    expect(first).toMatchObject({ state: 'draft', mine: true, rowVersion: 1, document: marks() });
    const own = await read(author, notes);
    expect(own).toMatchObject({ revisionId, editable: true, myDraftLayerId: first.layerId });
    expect(own.canvasFileId).not.toBeNull();
    expect((await read(colleague, notes)).data).toMatchObject([
      { layerId: first.layerId, mine: false },
    ]);
    const theirs = await read(reader, notes);
    expect(theirs.data).toEqual([]);
    expect(theirs.editable).toBe(true);
    const taken = await change(reader, 'DELETE', `${notes}/${first.layerId}`, 1);
    expect(taken.statusCode, taken.body).toBe(404);
  });

  it('is saved whole, and a stale or unconditional second save is refused', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    await saved(author, notes);

    const unconditional = await save(author, notes);
    const second = await save(author, notes, 1, marks('Moved'));
    const stale = await save(author, notes, 1);

    expect(unconditional.statusCode, unconditional.body).toBe(428);
    expect(second.json<DrawingNoteLayer>().rowVersion).toBe(2);
    expect(second.headers.etag).toBe('"2"');
    expect(stale.statusCode, stale.body).toBe(409);
    expect((await read(author, notes)).data).toMatchObject([{ document: marks('Moved') }]);
  });

  it('can be deleted by a colleague, and its words never reach the audit chain', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    const colleague = await colleagueOf(author, 'contractor_document_controller');
    const layer = await saved(author, notes);

    const removed = await change(colleague, 'DELETE', `${notes}/${layer.layerId}`, 1);

    expect(removed.statusCode, removed.body).toBe(200);
    expect((await read(author, notes)).data).toEqual([]);
    const { rows } = await run(
      `select * from audit_event
       where tenant_id = $1 and action like 'drawing_note.%'`,
      [TENANT],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain('Core drill');
  });

  it('refuses a text that holds an amount of money', async () => {
    const author = await documentController();
    const { notes } = await published(author);

    const refused = await save(author, notes, undefined, marks('Extra cost AED 4,500'));

    expect(refused.statusCode, refused.body).toBe(422);
    expect((await read(author, notes)).data).toEqual([]);
  });

  it('is written and shared by a site engineer', async () => {
    const author = await documentController();
    const reader = await documentController();
    const { notes } = await published(author, reader);
    const engineer = await colleagueOf(author, 'site_engineer');

    const draft = await saved(engineer, notes);
    expect((await read(engineer, notes)).editable).toBe(true);
    const shared = await shareNote(engineer, notes, 1);

    expect(shared.statusCode, shared.body).toBe(201);
    expect((await read(reader, notes)).data).toMatchObject([{ state: 'sealed', mine: false }]);
    expect(draft.rowVersion).toBe(1);
  });

  it.each(['project_manager', 'planner', 'hse_officer', 'foreman'])(
    'is written by the role %s',
    async (role) => {
      const author = await documentController();
      const { notes } = await published(author);

      await saved(await colleagueOf(author, role), notes);
    },
  );

  it('answers 404 to a person or company that may not see the drawing', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    const storekeeper = await colleagueOf(author, 'storekeeper');
    const stranger = await documentController();

    for (const who of [storekeeper, stranger]) {
      expect((await save(who, notes)).statusCode).toBe(404);
      expect((await shareNote(who, notes, 1)).statusCode).toBe(404);
      expect((await list(who, notes)).statusCode).toBe(404);
    }
  });

  it('has no page beyond the 2,000th', async () => {
    const author = await documentController();
    const { notes } = await published(author);

    const refused = await save(author, notes, undefined, {
      schema: 1,
      annotations: [{ page: 2001, kind: 'cloud', geometry: { rect: [1, 2, 3, 4] } }],
    });

    expect(refused.statusCode, refused.body).toBe(400);
  });
});

describe('sharing a note', () => {
  it('gives every holder of the drawing a copy that nobody can change or remove', async () => {
    const author = await documentController();
    const reader = await documentController();
    const { notes, drawingId, revisionId } = await published(author, reader);
    const draft = await saved(author, notes);
    const key = randomUUID();

    const shared = await shareNote(author, notes, 1, key);
    const replay = await shareNote(author, notes, 1, key);

    expect(shared.statusCode, shared.body).toBe(201);
    const copy = shared.json<DrawingNoteLayer>();
    expect(copy).toMatchObject({ state: 'sealed', rowVersion: null, document: marks() });
    expect(copy.layerId).not.toBe(draft.layerId);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect((await read(author, notes)).myDraftLayerId).toBeNull();
    expect((await read(reader, notes)).data).toMatchObject([
      { layerId: copy.layerId, state: 'sealed', mine: false },
    ]);
    const deleted = await change(author, 'DELETE', `${notes}/${copy.layerId}`, 1);
    expect(deleted.statusCode, deleted.body).toBe(404);
    for (const statement of [
      `update drawing_notes set file_sha256 = 'x' where id = '${copy.layerId}'`,
      `delete from drawing_notes where id = '${copy.layerId}'`,
      `truncate drawing_notes`,
    ]) {
      await expect(run(statement, [])).rejects.toThrow(/cannot be changed or removed/);
      await expect(
        database.withScope(
          { tenantId: TENANT, projectId: PROJECT, partyOrgId: author.person.organisationId },
          (tx) => tx.execute(sql.raw(statement)),
        ),
      ).rejects.toThrow();
    }

    // A company given the drawing later reads the shared copy with it.
    const late = await documentController();
    expect((await list(late, notes)).statusCode).toBe(404);
    const issued = await post(author, `${base}/${drawingId}/revisions/${revisionId}/issue`, {
      recipientOrgIds: [late.person.organisationId],
    });
    expect(issued.statusCode, issued.body).toBe(200);
    expect((await read(late, notes)).data).toMatchObject([{ layerId: copy.layerId }]);
  });

  it('needs the layer as it was seen, and something drawn on it', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    const nothing = await shareNote(author, notes, 1);
    await save(author, notes, undefined, { schema: 1, annotations: [] });

    const empty = await shareNote(author, notes, 1);
    await save(author, notes, 1);
    const stale = await shareNote(author, notes, 1);

    expect(nothing.statusCode, nothing.body).toBe(409);
    expect(empty.statusCode, empty.body).toBe(422);
    expect(stale.statusCode, stale.body).toBe(409);
  });
});

describe('the revision a note belongs to', () => {
  it('takes none before it is published', async () => {
    const author = await documentController();
    const { at } = await drawingWithFile(author);

    const refused = await save(author, `${at}/notes`);
    const seen = await read(author, `${at}/notes`);

    expect(refused.statusCode, refused.body).toBe(422);
    expect(seen).toMatchObject({ editable: false, data: [] });
  });

  it('keeps its notes when it is superseded, and takes no new ones', async () => {
    const author = await documentController();
    const reader = await documentController();
    const { notes, drawingId } = await published(author, reader);
    await saved(author, notes);
    expect((await shareNote(author, notes, 1)).statusCode).toBe(201);
    const left = await saved(author, notes);
    const next = (
      await post(author, `${base}/${drawingId}/revisions`, { reasonForIssue: 'Second issue' })
    ).json<{ id: string }>();
    await storeDrawingFile(fixture.adminPool, {
      tenantId: TENANT,
      projectId: PROJECT,
      userId: author.person.userId,
      orgId: author.person.organisationId,
      revisionId: next.id,
    });
    await post(
      author,
      `${base}/${drawingId}/revisions/${next.id}/share`,
      { recipientOrgIds: [reader.person.organisationId] },
      { 'if-match': '"1"' },
    );
    await publish(author, drawingId, next.id);

    const saveAfter = await save(author, notes, 1);
    const shareAfter = await shareNote(author, notes, 1);
    const old = await read(reader, notes);

    expect(saveAfter.statusCode, saveAfter.body).toBe(422);
    expect(shareAfter.statusCode, shareAfter.body).toBe(422);
    expect(old).toMatchObject({ editable: false, data: [{ state: 'sealed' }] });
    expect((await read(author, `${base}/${drawingId}/revisions/${next.id}/notes`)).data).toEqual(
      [],
    );
    const removed = await change(author, 'DELETE', `${notes}/${left.layerId}`, 1);
    expect(removed.statusCode, removed.body).toBe(200);
  });
});

describe('a company that lost its place', () => {
  it('writes nothing while suspended, and reads nothing once removed', async () => {
    const author = await documentController();
    const reader = await documentController();
    const { notes } = await published(author, reader);
    await saved(reader, notes);

    await run(`update participants set status = 'suspended' where id = $1`, [
      reader.person.participantId,
    ]);
    const whileSuspended = await save(reader, notes, 1);
    const sharing = await shareNote(reader, notes, 1);
    expect((await read(reader, notes)).editable).toBe(false);
    await run(`update participants set status = 'removed' where id = $1`, [
      reader.person.participantId,
    ]);
    const afterRemoval = await list(reader, notes);
    const writing = await save(reader, notes, 1);

    expect(whileSuspended.statusCode, whileSuspended.body).toBe(403);
    expect(sharing.statusCode, sharing.body).toBe(403);
    expect([403, 404]).toContain(afterRemoval.statusCode);
    expect([403, 404]).toContain(writing.statusCode);
  });
});
