import { DrawingNotesService } from '../../src/modules/document-control/notes/drawing-notes.service.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import {
  DRAWING_NOTE_LIMITS,
  type DrawingNoteLayer,
  type DrawingNotesResponse,
  type MarkupDocument,
} from '@pm/contracts';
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
async function drawingWithFile(author: SignedIn, contentType?: string) {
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
    ...(contentType === undefined ? {} : { contentType }),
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
async function published(author: SignedIn, reader?: SignedIn, contentType?: string) {
  const drawing = await drawingWithFile(author, contentType);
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

/** The first save of a layer. */
const save = (who: SignedIn, notes: string, document = marks()) =>
  change(who, 'PUT', `${notes}/me`, undefined, document);

/** Every later save names the layer it read, and its version. */
const resave = (
  who: SignedIn,
  notes: string,
  layerId: string,
  version: number | undefined,
  document = marks(),
) => change(who, 'PUT', `${notes}/${layerId}`, version, document);

async function saved(who: SignedIn, notes: string): Promise<DrawingNoteLayer> {
  const answer = await save(who, notes);
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<DrawingNoteLayer>();
}

const shareNote = (
  who: SignedIn,
  notes: string,
  layerId: string,
  version: number,
  key = randomUUID(),
) =>
  post(
    who,
    `${notes}/${layerId}/share`,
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
    const { layerId } = await saved(author, notes);

    const again = await save(author, notes);
    const unconditional = await resave(author, notes, layerId, undefined);
    const second = await resave(author, notes, layerId, 1, marks('Moved'));
    const stale = await resave(author, notes, layerId, 1);

    expect(again.statusCode, again.body).toBe(428);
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

    const refused = await save(author, notes, marks('Extra cost AED 4,500'));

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
    const shared = await shareNote(engineer, notes, draft.layerId, 1);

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
      expect((await shareNote(who, notes, randomUUID(), 1)).statusCode).toBe(404);
      expect((await list(who, notes)).statusCode).toBe(404);
    }
  });

  it('has no page beyond the 2,000th', async () => {
    const author = await documentController();
    const { notes } = await published(author);

    const refused = await save(author, notes, {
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

    const shared = await shareNote(author, notes, draft.layerId, 1, key);
    const replay = await shareNote(author, notes, draft.layerId, 1, key);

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
    const nothing = await shareNote(author, notes, randomUUID(), 1);
    const { layerId } = (
      await save(author, notes, { schema: 1, annotations: [] })
    ).json<DrawingNoteLayer>();

    const empty = await shareNote(author, notes, layerId, 1);
    await resave(author, notes, layerId, 1);
    const stale = await shareNote(author, notes, layerId, 1);

    expect(nothing.statusCode, nothing.body).toBe(409);
    expect(empty.statusCode, empty.body).toBe(422);
    expect(stale.statusCode, stale.body).toBe(409);
  });

  // A new layer starts at version 1 again, so a version alone would name the wrong layer.
  it('never lets an old tab share or overwrite a newer draft it did not show', async () => {
    const author = await documentController();
    const reader = await documentController();
    const { notes } = await published(author, reader);
    const first = await saved(author, notes);
    const key = randomUUID();
    const sent = await shareNote(author, notes, first.layerId, 1, key);
    expect(sent.statusCode, sent.body).toBe(201);
    const second = await saved(author, notes);

    const oldShare = await shareNote(author, notes, first.layerId, 1);
    const oldSave = await resave(author, notes, first.layerId, 1, marks('Old tab'));
    const keyReused = await shareNote(author, notes, second.layerId, 1, key);

    expect(oldShare.statusCode, oldShare.body).toBe(409);
    expect(oldSave.statusCode, oldSave.body).toBe(409);
    expect(keyReused.statusCode, keyReused.body).toBe(422);
    expect((await read(reader, notes)).data).toMatchObject([
      { layerId: sent.json<DrawingNoteLayer>().layerId },
    ]);
    expect((await read(author, notes)).myDraftLayerId).toBe(second.layerId);
  });

  it('does not let a colleague save or share a layer that is not their own', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    const colleague = await colleagueOf(author, 'contractor_document_controller');
    const { layerId } = await saved(author, notes);

    const theirSave = await resave(colleague, notes, layerId, 1, marks('Theirs'));
    const theirShare = await shareNote(colleague, notes, layerId, 1);

    expect(theirSave.statusCode, theirSave.body).toBe(409);
    expect(theirShare.statusCode, theirShare.body).toBe(409);
    expect((await read(author, notes)).data).toMatchObject([{ state: 'draft', document: marks() }]);
  });

  it('stops at twenty shared layers of one person on a revision', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    for (let shared = 0; shared < DRAWING_NOTE_LIMITS.sharedPerRevisionAndAuthor; shared += 1) {
      const { layerId } = await saved(author, notes);
      expect((await shareNote(author, notes, layerId, 1)).statusCode).toBe(201);
    }
    const { layerId } = await saved(author, notes);

    const refused = await shareNote(author, notes, layerId, 1);

    expect(refused.statusCode, refused.body).toBe(422);
    expect((await read(author, notes)).myDraftLayerId).toBe(layerId);
  });

  it('shows no copy to a repeated share once the company has left', async () => {
    const author = await documentController();
    const reader = await documentController();
    const { notes } = await published(author, reader);
    const { layerId } = await saved(reader, notes);
    const key = randomUUID();
    expect((await shareNote(reader, notes, layerId, 1, key)).statusCode).toBe(201);
    await run(`update participants set status = 'removed' where id = $1`, [
      reader.person.participantId,
    ]);

    const replay = await shareNote(reader, notes, layerId, 1, key);

    expect([403, 404]).toContain(replay.statusCode);
    expect(replay.body).not.toContain('Core drill');
  });
});

/** A person of another side of the project, with the role that side gives. */
async function partyOf(partyType: string, roleKey: string): Promise<SignedIn> {
  const person = await people.seat(PROJECT, { partyType });
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines": "all", "locations": "all"}'
     where project_member_id in (select id from project_members where user_id = $1)`,
    [person.userId, roleKey],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

describe.each([
  ['client', 'developer', 'developer_representative'],
  ['consultant', 'lead_consultant', 'resident_engineer'],
])('notes for the %s', (_side, partyType, role) => {
  it('keeps private layers apart, and shows shared copies to holders of the drawing', async () => {
    const author = await documentController();
    const holder = await partyOf(partyType, role);
    const { notes } = await published(author, holder);
    // Publication gives the revision to the companies on the project then; this one joins later.
    const outsider = await partyOf(partyType, role);
    const theirs = await saved(author, notes);

    expect((await read(holder, notes)).data).toEqual([]);
    const own = await saved(holder, notes);
    expect((await read(author, notes)).data).toMatchObject([{ layerId: theirs.layerId }]);
    expect((await read(holder, notes)).data).toMatchObject([{ layerId: own.layerId }]);

    const shared = await shareNote(holder, notes, own.layerId, 1);
    expect(shared.statusCode, shared.body).toBe(201);
    const copy = shared.json<DrawingNoteLayer>();
    expect((await read(author, notes)).data).toMatchObject([
      { layerId: copy.layerId, state: 'sealed', mine: false },
      { layerId: theirs.layerId, state: 'draft' },
    ]);
    const next = await saved(holder, notes);
    const removed = await change(holder, 'DELETE', `${notes}/${next.layerId}`, 1);
    expect(removed.statusCode, removed.body).toBe(200);

    for (const refused of [
      await list(outsider, notes),
      await save(outsider, notes),
      await resave(outsider, notes, theirs.layerId, 1),
      await shareNote(outsider, notes, theirs.layerId, 1),
      await change(outsider, 'DELETE', `${notes}/${theirs.layerId}`, 1),
    ]) {
      expect(refused.statusCode, refused.body).toBe(404);
    }
  });
});

describe('what a person may do at this moment', () => {
  it('lets a person limited to another discipline read the notes and write none', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    const engineer = await colleagueOf(author, 'site_engineer');
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": ["STR"], "locations": "all"}'
       where project_member_id in (select id from project_members where user_id = $1)`,
      [engineer.person.userId],
    );

    const seen = await read(engineer, notes);
    const written = await save(engineer, notes);

    expect(seen.editable).toBe(false);
    expect(written.statusCode, written.body).toBe(403);
  });

  it('refuses a person whose role is taken away during the session', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    const engineer = await colleagueOf(author, 'site_engineer');
    const { layerId } = await saved(engineer, notes);

    await run(
      `delete from project_member_roles
       where project_member_id in (select id from project_members where user_id = $1)`,
      [engineer.person.userId],
    );

    expect([403, 404]).toContain((await list(engineer, notes)).statusCode);
    expect([403, 404]).toContain((await resave(engineer, notes, layerId, 1)).statusCode);
    expect([403, 404]).toContain((await shareNote(engineer, notes, layerId, 1)).statusCode);
  });

  it('deletes only the version it saw, and only with a condition', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    const { layerId } = await saved(author, notes);
    await resave(author, notes, layerId, 1, marks('Moved'));

    const old = await change(author, 'DELETE', `${notes}/${layerId}`, 1);
    const unconditional = await change(author, 'DELETE', `${notes}/${layerId}`, undefined);

    expect(old.statusCode, old.body).toBe(409);
    expect(unconditional.statusCode, unconditional.body).toBe(428);
    expect((await read(author, notes)).myDraftLayerId).toBe(layerId);
  });

  // The permission guard and row security refuse such a company first. This holds the service to
  // refusing by itself: its repository here finds the revision for anyone.
  it('gives nothing to a company that takes no part, whatever the repository finds', async () => {
    const author = await documentController();
    const found = { revision: { container: 'published', attachmentId: null, fileSha256: null } };
    const service = new DrawingNotesService({
      database,
      repository: {
        revision: () => Promise.resolve(found),
        notes: () => Promise.resolve([]),
      },
    } as unknown as ConstructorParameters<typeof DrawingNotesService>[0]);
    const askAs = (orgId: string) =>
      service.list(
        {
          caller: { tenantId: TENANT, userId: author.person.userId, orgId },
          scope: { tenantId: TENANT, projectId: PROJECT, partyOrgId: orgId },
          projectId: PROJECT,
          drawingId: randomUUID(),
          revisionId: randomUUID(),
        },
        () => Promise.resolve(true),
      );

    await expect(askAs(author.person.organisationId)).resolves.toMatchObject({ data: [] });
    await expect(askAs(randomUUID())).rejects.toMatchObject({ status: 404 });
  });

  it('takes no notes on a revision whose file is not a PDF', async () => {
    const author = await documentController();
    const { notes } = await published(author, undefined, 'image/png');

    const refused = await save(author, notes);

    expect(refused.statusCode, refused.body).toBe(422);
    expect(await read(author, notes)).toMatchObject({ canvasFileId: null, editable: false });
  });

  it('lets a person who moved to another company start a layer of their own there', async () => {
    const author = await documentController();
    const other = await documentController();
    const { notes } = await published(author, other);
    const mover = await colleagueOf(author, 'site_engineer');
    await saved(mover, notes);

    // A membership never moves: the old one ends, and the person joins the other company.
    const { userId } = mover.person;
    await run(
      `delete from project_member_roles
       where project_member_id in (select id from project_members where user_id = $1)`,
      [userId],
    );
    await run(`delete from project_members where user_id = $1`, [userId]);
    await run(`delete from memberships where user_id = $1`, [userId]);
    await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
      TENANT,
      userId,
      other.person.organisationId,
    ]);
    const seatId = randomUUID();
    await run(
      `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
       values ($1, $2, $3, $4, $5)`,
      [seatId, TENANT, PROJECT, userId, other.person.participantId],
    );
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       values ($1, $2, 'site_engineer', '{"disciplines": "all", "locations": "all"}')`,
      [TENANT, seatId],
    );
    const browser = new Browser(app);
    await browser.signIn(mover.person.subject);
    const moved = { person: mover.person, browser };

    const first = await save(moved, notes, marks('From the new company'));

    expect(first.statusCode, first.body).toBe(200);
    expect((await read(moved, notes)).data).toMatchObject([
      { organisationId: other.person.organisationId },
    ]);
  });

  it('names the company of a layer in both languages', async () => {
    const author = await documentController();
    const { notes } = await published(author);
    await run(`update organisations set legal_name_ar = $2 where id = $1`, [
      author.person.organisationId,
      'شركة',
    ]);

    const layer = await saved(author, notes);

    expect(layer).toMatchObject({ organisationName: 'Org', organisationNameAr: 'شركة' });
  });
});

// The revision is checked when the note is written; a supersede can land in between.
describe('a note that races a supersede', () => {
  async function whileSuperseding(revisionId: string, act: () => ReturnType<typeof save>) {
    const holder = await fixture.adminPool.connect();
    try {
      await holder.query('begin');
      await holder.query(
        `update drawing_revisions set container = 'archived', archive_reason = 'superseded' where id = $1`,
        [revisionId],
      );
      const answer = act();
      await expect
        .poll(
          async () =>
            (await run(`select 1 from pg_stat_activity where wait_event_type = 'Lock'`, []))
              .rowCount,
          { timeout: 10_000 },
        )
        .toBeGreaterThan(0);
      await holder.query('commit');
      return await answer;
    } finally {
      holder.release();
    }
  }

  it('is answered 422 for a first save and for a share', async () => {
    const author = await documentController();
    const saving = await published(author);
    const refusedSave = await whileSuperseding(saving.revisionId, () => save(author, saving.notes));
    const sharing = await published(author);
    const { layerId } = await saved(author, sharing.notes);
    const refusedShare = await whileSuperseding(sharing.revisionId, () =>
      shareNote(author, sharing.notes, layerId, 1),
    );

    expect(refusedSave.statusCode, refusedSave.body).toBe(422);
    expect(refusedShare.statusCode, refusedShare.body).toBe(422);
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
    const sent = await saved(author, notes);
    expect((await shareNote(author, notes, sent.layerId, 1)).statusCode).toBe(201);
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

    const saveAfter = await resave(author, notes, left.layerId, 1);
    const shareAfter = await shareNote(author, notes, left.layerId, 1);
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
    const { layerId } = await saved(reader, notes);

    await run(`update participants set status = 'suspended' where id = $1`, [
      reader.person.participantId,
    ]);
    const whileSuspended = await resave(reader, notes, layerId, 1);
    const sharing = await shareNote(reader, notes, layerId, 1);
    expect((await read(reader, notes)).editable).toBe(false);
    await run(`update participants set status = 'removed' where id = $1`, [
      reader.person.participantId,
    ]);
    const afterRemoval = await list(reader, notes);
    const writing = await resave(reader, notes, layerId, 1);

    expect(whileSuspended.statusCode, whileSuspended.body).toBe(403);
    expect(sharing.statusCode, sharing.body).toBe(403);
    expect([403, 404]).toContain(afterRemoval.statusCode);
    expect([403, 404]).toContain(writing.statusCode);
  });
});
