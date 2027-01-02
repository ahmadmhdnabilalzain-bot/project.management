/**
 * Contract revisions of a drawing (design 02 §2.3): a drawing registered as IFC starts at C01, and
 * a design drawing is issued for construction once, by the consultant that originates it. Signed-in
 * people on the real tables and row security.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import type { Database } from '../../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { storeDrawingFile } from '../support/drawing-files.js';
import { waitForLockWait } from '../support/lock-wait.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { type Person, seatsOn } from '../support/seats.js';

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

async function signedIn(partyType: string, role: string): Promise<SignedIn> {
  const person = await people.seat(PROJECT, { partyType, role });
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

const consultant = () => signedIn('lead_consultant', 'consultant_document_controller');

const post = (who: SignedIn, url: string, payload: object, headers: Record<string, string> = {}) =>
  who.browser.request(
    'POST',
    url,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"`, ...headers },
    undefined,
    payload,
  );

interface Shown {
  readonly drawingType: string;
  readonly rowVersion: number;
  readonly contractRevisionPending: boolean;
  readonly actions: readonly string[];
  readonly constructionIssue: { readonly at: string; readonly byName: string | null } | null;
  readonly revisions: readonly { readonly code: string; readonly seq: number }[];
}

const read = async (who: SignedIn, drawingId: string): Promise<Shown> => {
  const answer = await who.browser.request('GET', `${base}/${drawingId}`);
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<Shown>();
};

async function register(author: SignedIn, drawingType: string): Promise<string> {
  const answer = await post(author, base, {
    titleEn: 'Ground floor plan',
    disciplineCode: 'ARC',
    drawingType,
  });
  expect(answer.statusCode, answer.body).toBe(201);
  return answer.json<{ id: string }>().id;
}

const startRevision = (who: SignedIn, drawingId: string) =>
  post(who, `${base}/${drawingId}/revisions`, { reasonForIssue: 'Issue' });

/** A revision with its file, scanned; returns the address of its moves. */
async function revisionWithFile(author: SignedIn, drawingId: string) {
  const answer = await startRevision(author, drawingId);
  expect(answer.statusCode, answer.body).toBe(201);
  const revision = answer.json<{ id: string; code: string; seq: number }>();
  await storeDrawingFile(fixture.adminPool, {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: author.person.userId,
    orgId: author.person.organisationId,
    revisionId: revision.id,
  });
  return { ...revision, at: `${base}/${drawingId}/revisions/${revision.id}` };
}

const share = (author: SignedIn, at: string, to: SignedIn) =>
  post(
    author,
    `${at}/share`,
    { recipientOrgIds: [to.person.organisationId] },
    { 'if-match': '"1"' },
  );

async function publishRevision(author: SignedIn, drawingId: string, reviewer: SignedIn) {
  const revision = await revisionWithFile(author, drawingId);
  const shared = await share(author, revision.at, reviewer);
  expect(shared.statusCode, shared.body).toBe(200);
  const published = await post(author, `${revision.at}/publish`, {}, { 'if-match': '"2"' });
  expect(published.statusCode, published.body).toBe(200);
  return revision;
}

const issue = async (
  who: SignedIn,
  drawingId: string,
  headers: Record<string, string> = {},
  version?: number,
) =>
  post(
    who,
    `${base}/${drawingId}/issue-for-construction`,
    {},
    { 'if-match': `"${String(version ?? (await rowVersion(drawingId)))}"`, ...headers },
  );

const rowVersion = async (drawingId: string) =>
  (
    await fixture.adminPool.query<{ version: number }>(
      `select version from drawings where id = $1`,
      [drawingId],
    )
  ).rows[0]?.version ?? 0;

/** Writes as an import would: past the triggers, which keep such a row from arising here. */
async function pastTheChecks(text: string, values: unknown[]): Promise<void> {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(text, values);
    await client.query('commit');
  } finally {
    client.release();
  }
}

const stored = async (drawingId: string) =>
  (
    await run(
      `select drawing_type, revision_phase, construction_issued_by from drawings where id = $1`,
      [drawingId],
    )
  ).rows[0] as Record<string, string | null>;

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
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a drawing registered as issued for construction', () => {
  it('starts at C01 and goes on to C02', async () => {
    const author = await consultant();
    const reviewer = await consultant();
    const id = await register(author, 'ifc');

    const first = await publishRevision(author, id, reviewer);
    const second = await startRevision(author, id);

    expect([first.code, second.json<{ code: string }>().code]).toEqual(['C01', 'C02']);
    const shown = await read(author, id);
    // It never was a design drawing here: nothing to say about when it turned.
    expect(shown.constructionIssue).toBeNull();
    expect(shown.actions).not.toContain('issue-for-construction');
  });

  it('is refused a second issue for construction', async () => {
    const author = await consultant();
    const id = await register(author, 'ifc');

    const answer = await issue(author, id);

    expect(answer.statusCode, answer.body).toBe(422);
  });
});

describe('issuing a design drawing for construction', () => {
  it('turns it contract: C01 next, the count of all revisions goes on', async () => {
    const author = await consultant();
    const reviewer = await consultant();
    const id = await register(author, 'detailed_design');
    await publishRevision(author, id, reviewer);
    await publishRevision(author, id, reviewer);
    expect((await read(author, id)).actions).toContain('issue-for-construction');

    const answer = await issue(author, id);

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json<Shown>().drawingType).toBe('ifc');
    const third = await publishRevision(author, id, reviewer);
    const fourth = await startRevision(author, id);
    expect([third.code, third.seq, fourth.json<{ code: string }>().code]).toEqual([
      'C01',
      3,
      'C02',
    ]);
    const shown = await read(author, id);
    expect(shown.revisions.map((revision) => revision.code)).toEqual(['C02', 'C01', 'P02', 'P01']);
    expect(shown.actions).not.toContain('issue-for-construction');
  });

  it('says when and by whom, by name inside the company only', async () => {
    const author = await consultant();
    const other = await consultant();
    const id = await register(author, 'concept');
    const before = Date.now();

    await issue(author, id);

    const own = (await read(author, id)).constructionIssue;
    const theirs = (await read(other, id)).constructionIssue;
    expect(own?.byName).toBe('Person');
    expect(theirs).toEqual({ at: own?.at, byName: null });
    expect(Date.parse(own?.at ?? '')).toBeGreaterThanOrEqual(before - 5_000);
    expect((await stored(id))['construction_issued_by']).toBe(author.person.userId);
  });

  it('is audited once, also when the same request is sent again', async () => {
    const author = await consultant();
    const id = await register(author, 'schematic');
    const key = { 'idempotency-key': `"${randomUUID()}"` };
    const version = await rowVersion(id);

    const first = await issue(author, id, key, version);
    const again = await issue(author, id, key, version);

    expect(first.statusCode, first.body).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const { rows } = await run(
      `select actor_id from audit_event
       where tenant_id = $1 and action = 'drawing.issued_for_construction' and record_id = $2`,
      [TENANT, id],
    );
    expect(rows).toEqual([{ actor_id: author.person.userId }]);
  });

  it('is refused on a record read before it last changed', async () => {
    const author = await consultant();
    const id = await register(author, 'concept');

    const answer = await issue(author, id, {}, (await rowVersion(id)) + 1);

    expect(answer.statusCode, answer.body).toBe(409);
    expect((await stored(id))['revision_phase']).toBe('preliminary');
  });

  it('is refused while a revision is in progress or shared', async () => {
    const author = await consultant();
    const reviewer = await consultant();
    const id = await register(author, 'detailed_design');
    const revision = await revisionWithFile(author, id);

    const inProgress = await issue(author, id);
    await share(author, revision.at, reviewer);
    const shared = await issue(author, id);

    expect([inProgress.statusCode, shared.statusCode]).toEqual([422, 422]);
    expect((await stored(id))['revision_phase']).toBe('preliminary');
    expect((await read(author, id)).actions).not.toContain('issue-for-construction');
  });

  it('is refused for a shop drawing, which its approval speaks for', async () => {
    const author = await consultant();
    const id = await register(author, 'shop_drawing');

    const answer = await issue(author, id);

    expect(answer.statusCode, answer.body).toBe(422);
    expect((await read(author, id)).actions).not.toContain('issue-for-construction');
  });

  it.each([
    ['the client', 'developer', 'client_representative', 404],
    ['a contractor', 'main_contractor', 'contractor_document_controller', 404],
    ['another consultant', 'lead_consultant', 'consultant_document_controller', 404],
  ])('is refused for %s', async (_who, partyType, role, status) => {
    const author = await consultant();
    const stranger = await signedIn(partyType, role);
    const id = await register(author, 'detailed_design');

    const answer = await issue(stranger, id);

    expect(answer.statusCode, answer.body).toBe(status);
    expect(await stored(id)).toMatchObject({
      drawing_type: 'detailed_design',
      revision_phase: 'preliminary',
    });
  });

  it('is refused to a consultant who may send drawings for review but not publish them', async () => {
    const author = await signedIn('design_subconsultant', 'consultant_document_controller');
    const id = await register(author, 'detailed_design');

    const answer = await issue(author, id);

    expect(answer.statusCode, answer.body).toBe(403);
    expect((await stored(id))['revision_phase']).toBe('preliminary');
  });

  // No route makes one: a design drawing of a contractor can only come from imported records.
  it('is refused for a contractor even on a design drawing it originates', async () => {
    const contractor = await signedIn('main_contractor', 'contractor_document_controller');
    const id = await register(contractor, 'shop_drawing');
    await pastTheChecks(`update drawings set drawing_type = 'concept' where id = $1`, [id]);

    const answer = await issue(contractor, id);

    expect(answer.statusCode, answer.body).toBe(403);
    expect((await stored(id))['revision_phase']).toBe('preliminary');
  });

  it('waits for a revision that is being started, and then refuses', async () => {
    const author = await consultant();
    const id = await register(author, 'detailed_design');
    const version = await rowVersion(id);
    const caller = {
      tenantId: TENANT,
      projectId: PROJECT,
      userId: author.person.userId,
      orgId: author.person.organisationId,
    };

    let pending: ReturnType<typeof issue> | undefined;
    await database.withScope(
      { tenantId: TENANT, projectId: PROJECT, partyOrgId: caller.orgId },
      async (tx) => {
        // A revision started and not yet committed.
        await app.app.get(DrawingService).createRevision(caller, id, { reasonForIssue: 'x' }, tx);
        pending = issue(author, id, {}, version);
        await waitForLockWait(fixture.adminPool, pending);
      },
    );

    const answer = await pending;
    expect(answer?.statusCode, answer?.body).toBe(422);
    expect((await stored(id))['revision_phase']).toBe('preliminary');
  });

  it('lets an issue and a new revision at the same moment agree on one series', async () => {
    const author = await consultant();
    const id = await register(author, 'detailed_design');
    const version = await rowVersion(id);

    const [issued, revised] = await Promise.all([
      issue(author, id, {}, version),
      startRevision(author, id),
    ]);

    // Either may be first; a preliminary revision of a contract drawing must never come out.
    const phase = (await stored(id))['revision_phase'];
    const code = revised.json<{ code?: string }>().code;
    expect([
      [200, 'contract', 'C01'],
      [422, 'preliminary', 'P01'],
    ]).toContainEqual([issued.statusCode, phase, code]);
  });
});

describe('between the issue for construction and the first contract revision', () => {
  /** As the register lists it and as its page reads it: the two never differ. */
  const pending = async (who: SignedIn, id: string) => {
    const answer = await who.browser.request('GET', `${base}?limit=100`);
    expect(answer.statusCode, answer.body).toBe(200);
    const listed = answer
      .json<{ data: { id: string; contractRevisionPending: boolean }[] }>()
      .data.find((drawing) => drawing.id === id);
    const shown = await read(who, id);
    expect(listed?.contractRevisionPending).toBe(shown.contractRevisionPending);
    return shown.contractRevisionPending;
  };

  it('says so to every company until a contract revision is published', async () => {
    const author = await consultant();
    const reviewer = await consultant();
    const outsider = await signedIn('main_contractor', 'contractor_document_controller');
    const id = await register(author, 'detailed_design');
    await publishRevision(author, id, reviewer);
    const beforeIssue = await pending(reviewer, id);

    await issue(author, id);
    const issued = [await pending(author, id), await pending(outsider, id)];
    await publishRevision(author, id, reviewer);

    expect(beforeIssue).toBe(false);
    expect(issued).toEqual([true, true]);
    // Also for a company that holds no grant on the contract revision.
    expect([await pending(author, id), await pending(outsider, id)]).toEqual([false, false]);
  });

  it('reads as not published for a drawing registered so, before and after a withdrawal', async () => {
    const author = await consultant();
    const reviewer = await consultant();
    const id = await register(author, 'ifc');
    const unpublished = await pending(author, id);
    const first = await publishRevision(author, id, reviewer);
    const { version } = (
      await run(`select version from drawing_revisions where id = $1`, [first.id])
    ).rows[0] as { version: number };

    const withdrawn = await post(
      author,
      `${base}/${id}/revisions/${first.id}/withdraw`,
      { reason: 'Issued in error' },
      { 'if-match': `"${String(version)}"` },
    );

    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    // Registered as for construction with nothing published yet is simply not published.
    expect(unpublished).toBe(false);
    // Withdrawn: no current revision, and no issue action was ever taken on this one.
    expect(await pending(author, id)).toBe(false);
  });

  it('says so of a drawing issued before it had any revision', async () => {
    const author = await consultant();
    const id = await register(author, 'concept');

    await issue(author, id);

    expect(await pending(author, id)).toBe(true);
  });
});

describe('issued for tender', () => {
  const forTender = (who: SignedIn, drawingId: string) =>
    post(who, `${base}/${drawingId}/revisions`, { reasonForIssue: 'Tender', statusCode: 'IFT' });

  it('offers it on a design drawing and keeps the code on the revision', async () => {
    const author = await consultant();
    const drawingId = await register(author, 'detailed_design');
    expect((await read(author, drawingId)).actions).toContain('issue-for-tender');

    const answer = await forTender(author, drawingId);

    expect(answer.statusCode, answer.body).toBe(201);
    expect(answer.json<{ statusCode: string }>().statusCode).toBe('IFT');
    // Not while a revision is on its way.
    expect((await read(author, drawingId)).actions).not.toContain('issue-for-tender');
  });

  it.each(['shop_drawing', 'as_built'])('never for a %s', async (drawingType) => {
    const author = await consultant();
    const drawingId = await register(author, drawingType);
    expect((await read(author, drawingId)).actions).not.toContain('issue-for-tender');

    const answer = await forTender(author, drawingId);

    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json<{ code: string }>().code).toBe('REVISION_STATE_INVALID');
    expect((await read(author, drawingId)).revisions).toEqual([]);
  });

  it('not once the current published revision is issued for construction', async () => {
    const author = await consultant();
    const drawingId = await register(author, 'ifc');
    await publishRevision(author, drawingId, await consultant());
    expect((await read(author, drawingId)).actions).not.toContain('issue-for-tender');

    const answer = await forTender(author, drawingId);

    expect(answer.statusCode, answer.body).toBe(422);
    expect((await read(author, drawingId)).revisions).toHaveLength(1);
  });

  it('not after a revision published with the code for construction', async () => {
    const author = await consultant();
    const drawingId = await register(author, 'detailed_design');
    const revision = await publishRevision(author, drawingId, await consultant());
    await pastTheChecks(`update drawing_revisions set status_code = 'IFC' where id = $1`, [
      revision.id,
    ]);
    expect((await read(author, drawingId)).actions).not.toContain('issue-for-tender');

    const answer = await forTender(author, drawingId);

    expect(answer.statusCode, answer.body).toBe(422);
  });
});
