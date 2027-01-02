import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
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

/** The drawing routes for a signed-in person: the real session source, tables and row security. */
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
async function documentController(
  as = { partyType: 'main_contractor', role: 'project_manager' },
  extra = 'contractor_document_controller',
): Promise<SignedIn> {
  const person = await people.seat(PROJECT, as);
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key)
     select tenant_id, id, $2 from project_members
     where participant_id = $1
     on conflict do nothing`,
    [person.participantId, extra],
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

const suspendedReads = async () =>
  (
    await fixture.adminPool.query<{ total: number }>(
      `select count(*)::int as total from audit_event
       where tenant_id = $1 and action = 'auth.suspended.read'`,
      [TENANT],
    )
  ).rows[0]?.total;

describe('a drawing file taken by a suspended company', () => {
  it('is recorded in the audit chain before the link is handed out', async () => {
    const author = await documentController();
    const { at, revisionId } = await drawingWithFile(author);

    const active = await author.browser.request('GET', `${at}/file`);
    expect(active.statusCode, active.body).toBe(200);
    expect(await suspendedReads()).toBe(0);
    await run(`update participants set status = 'suspended' where id = $1`, [
      author.person.participantId,
    ]);
    const suspended = await author.browser.request('GET', `${at}/file`);

    expect(suspended.statusCode, suspended.body).toBe(200);
    expect(await suspendedReads()).toBe(1);
    const { rows } = await run(
      `select record_type, record_id from audit_event
       where tenant_id = $1 and action = 'auth.suspended.read'`,
      [TENANT],
    );
    expect(rows).toEqual([{ record_type: 'drawing_revision', record_id: revisionId }]);
  });
});

describe('issuing a published drawing to a company that joined later', () => {
  it('gives it the revision, once, and only for the originating company', async () => {
    const author = await documentController();
    const reviewer = await documentController();
    const { drawingId, revisionId, at } = await drawingWithFile(author);
    const shared = await post(
      author,
      `${at}/share`,
      { recipientOrgIds: [reviewer.person.organisationId] },
      { 'if-match': '"1"' },
    );
    expect(shared.statusCode, shared.body).toBe(200);
    await publish(author, drawingId, revisionId);
    const late = await documentController();
    const seenByLate = async () =>
      (await late.browser.request('GET', `${base}/${drawingId}`)).json<{ revisions: unknown[] }>()
        .revisions;
    expect(await seenByLate()).toEqual([]);
    const body = { recipientOrgIds: [late.person.organisationId] };

    const refused = await post(reviewer, `${at}/issue`, body);
    const empty = await post(author, `${at}/issue`, { recipientOrgIds: [] });
    const key = { 'idempotency-key': `"${randomUUID()}"` };
    const issued = await post(author, `${at}/issue`, body, key);
    const again = await post(author, `${at}/issue`, body, key);

    expect(refused.statusCode, refused.body).toBe(403);
    expect(empty.statusCode, empty.body).toBe(400);
    expect(issued.statusCode, issued.body).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(await seenByLate()).toMatchObject([{ code: 'P01', container: 'published' }]);
  });
});

describe('the drawings a reader can open', () => {
  it('are all that the list of openable drawings holds, for each party', async () => {
    const contractor = await documentController();
    const consultant = await documentController(
      { partyType: 'lead_consultant', role: 'consultant_document_controller' },
      'consultant_document_controller',
    );
    const client = await documentController(
      { partyType: 'developer', role: 'developer_representative' },
      'developer_representative',
    );
    const kept = await drawingWithFile(contractor);
    const sent = await drawingWithFile(contractor);
    await post(
      contractor,
      `${sent.at}/share`,
      { recipientOrgIds: [consultant.person.organisationId] },
      { 'if-match': '"1"' },
    );
    const own = [kept.drawingId, sent.drawingId];
    const listed = async (who: SignedIn, query: string) =>
      (await who.browser.request('GET', `${base}?limit=200${query}`))
        .json<{ data: { id: string }[] }>()
        .data.map((row) => row.id)
        .filter((id) => own.includes(id))
        .sort();
    const openable = '&filter%5Bcontainer%5D=wip,shared,published';

    for (const [who, theirs] of [
      [contractor, own],
      [consultant, [sent.drawingId]],
      [client, []],
    ] as const) {
      // The register itself stays open to the whole project.
      expect(await listed(who, '')).toEqual([...own].sort());
      expect(await listed(who, openable)).toEqual([...theirs].sort());
    }
  });
});

describe('a withdrawn drawing', () => {
  it('has no file to give, so the list of openable drawings leaves it out', async () => {
    const author = await documentController();
    const reviewer = await documentController(
      { partyType: 'lead_consultant', role: 'consultant_document_controller' },
      'consultant_document_controller',
    );
    const withdrawn = await drawingWithFile(author);
    const shared = await post(
      author,
      `${withdrawn.at}/share`,
      { recipientOrgIds: [reviewer.person.organisationId] },
      { 'if-match': '"1"' },
    );
    expect(shared.statusCode, shared.body).toBe(200);
    await publish(author, withdrawn.drawingId, withdrawn.revisionId);
    const done = await post(
      author,
      `${withdrawn.at}/withdraw`,
      { reason: 'Superseded on site' },
      { 'if-match': '"3"' },
    );
    expect(done.statusCode, done.body).toBe(200);
    const listed = async (query: string) =>
      (await author.browser.request('GET', `${base}?limit=200${query}`))
        .json<{ data: { id: string }[] }>()
        .data.filter((row) => row.id === withdrawn.drawingId).length;

    expect(await listed('')).toBe(1);
    expect(await listed('&filter%5Bcontainer%5D=wip,shared,published')).toBe(0);
    const file = await author.browser.request('GET', `${withdrawn.at}/file`);
    expect(file.statusCode, file.body).toBe(404);
  });
});
