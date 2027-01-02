import { createHash, randomUUID } from 'node:crypto';
import { drawingRevisionSharedV1, type Pin, type PinPage, type SheetPinPage } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { measureSheetsConsumer } from '../../src/modules/document-control/pins/measure-sheets.consumer.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { Database } from '../../src/platform/database/database.js';
import {
  OverlayError,
  type OverlayErrorCode,
} from '../../src/platform/documents/overlay/errors.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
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

/** Pins on drawings, per party, through real sessions, tables and row security. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let database: Database;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const LOCATION = randomUUID();
const API = `/api/v1/projects/${PROJECT}`;

const CAST = {
  /** Draws the sheets. No part in any blocker, and not a party that oversees them all. */
  author: ['enabling_contractor', 'contractor_document_controller'],
  /** The main contractor on site: raises the blockers and pins them. */
  main: ['main_contractor', 'site_engineer'],
  /** The company that is asked to clear the first blocker. */
  blocking: ['enabling_contractor', 'site_engineer'],
  /** Another contractor, a party to nothing. */
  outsider: ['enabling_contractor', 'site_engineer'],
  consultant: ['supervision_consultant', 'resident_engineer'],
} as const;
type Who = keyof typeof CAST;

interface Member extends Person {
  readonly browser: Browser;
}
let cast: Record<Who, Member>;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const call = (
  who: Who | Member,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  { body, ifMatch, key }: { body?: object; ifMatch?: number; key?: string } = {},
) => {
  const member = typeof who === 'string' ? cast[who] : who;
  return member.browser.request(
    method,
    url,
    method === 'GET'
      ? {}
      : {
          'x-pm-csrf': '1',
          origin: ORIGIN,
          'idempotency-key': `"${key ?? randomUUID()}"`,
          ...(ifMatch === undefined ? {} : { 'if-match': `"${String(ifMatch)}"` }),
        },
    undefined,
    body,
  );
};

async function join(who: Who, seat: ReturnType<typeof seatsOn>): Promise<Member> {
  const [partyType, roleKey] = CAST[who];
  const person = await seat.seat(PROJECT);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles
        set role_key = $2, abac_conditions = '{"disciplines":"all","locations":"all"}'
      where project_member_id in
       (select id from project_members where participant_id = $1)`,
    [person.participantId, roleKey],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { ...person, browser };
}

interface Sheet {
  readonly drawingId: string;
  readonly revisionId: string;
}

interface Page {
  readonly width: number;
  readonly height: number;
}

const storage = new InMemoryObjectStorage();
const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

/** The stand-in for a PDF: its pages, as JSON. The compositor's own tests read real files. */
async function revise(drawingId: string, pages: readonly Page[] = [A1]): Promise<string> {
  const response = await call('author', 'POST', `${API}/drawings/${drawingId}/revisions`, {
    body: { reasonForIssue: 'Issue' },
  });
  expect(response.statusCode, response.body).toBe(201);
  const { id } = response.json<{ id: string }>();
  const bytes = new TextEncoder().encode(JSON.stringify({ id, pages }));
  const fileId = await storeDrawingFile(
    fixture.adminPool,
    {
      tenantId: TENANT,
      projectId: PROJECT,
      userId: cast.author.userId,
      orgId: cast.author.organisationId,
      revisionId: id,
    },
    'clean',
    createHash('sha256').update(bytes).digest('hex'),
  );
  const stored = await run(`select storage_key from grt_attachments where id = $1`, [fileId]);
  storage.simulateUpload(
    (stored.rows[0] as { storage_key: string }).storage_key,
    bytes,
    'application/pdf',
  );
  const shared = await call(
    'author',
    'POST',
    `${API}/drawings/${drawingId}/revisions/${id}/share`,
    { body: { recipientOrgIds: [cast.main.organisationId] }, ifMatch: 1 },
  );
  expect(shared.statusCode, shared.body).toBe(200);
  return id;
}

const A1 = { width: 2384, height: 1684 };
const A0 = { width: 3370, height: 2384 };

/** Delivers the measuring job of a shared revision, as the relay and the worker would. */
async function measured(revisionId: string, refuse?: OverlayErrorCode) {
  const found = await run(
    `select * from outbox_event where event_type = $1 and aggregate_id = $2
      order by occurred_at desc limit 1`,
    [drawingRevisionSharedV1.type, revisionId],
  );
  const row = found.rows[0] as { id: string; payload: Record<string, unknown> };
  const consumer = measureSheetsConsumer({
    compositor: {
      pageFrames: (bytes) =>
        refuse === undefined
          ? Promise.resolve(
              (JSON.parse(new TextDecoder().decode(bytes)) as { pages: Page[] }).pages,
            )
          : Promise.reject(new OverlayError(refuse)),
    },
    storage,
    maxSourceBytes: 1 << 20,
    logger: createCapturingLogger().logger,
  });
  const envelope = await signEnvelope(
    {
      eventId: row.id,
      eventType: drawingRevisionSharedV1.type,
      consumer: consumer.name,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: 'drawing_revision',
      aggregateId: revisionId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-measure',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'user', id: cast.author.userId },
      rulePackVersion: null,
      payload: row.payload,
    },
    keys,
  );
  return runConsumerDelivery(
    { database, keys, clock: systemClock, logger: createCapturingLogger().logger },
    consumer,
    envelope,
  );
}

/** Publishing a shop drawing waits for a submittal, so the service is told it is approved. */
async function publish(sheet: Sheet): Promise<void> {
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
    userId: cast.author.userId,
    orgId: cast.author.organisationId,
  };
  await service.move(caller, sheet.drawingId, sheet.revisionId, 'publish', 2, {});
}

async function publishedSheet(): Promise<Sheet> {
  const response = await call('author', 'POST', `${API}/drawings`, {
    body: { titleEn: 'Ground floor', disciplineCode: 'ARC', drawingType: 'shop_drawing' },
  });
  expect(response.statusCode, response.body).toBe(201);
  const drawingId = response.json<{ id: string }>().id;
  const sheet = { drawingId, revisionId: await revise(drawingId) };
  await publish(sheet);
  return sheet;
}

let blockers = 0;
async function raise(
  title: string,
  { by, against }: { by: Who; against: Who } = { by: 'main', against: 'blocking' },
): Promise<string> {
  blockers += 1;
  const response = await call(by, 'POST', `${API}/blockers`, {
    body: {
      clientId: randomUUID(),
      blockedOrgId: cast[by].organisationId,
      blockingOrgId: cast[against].organisationId,
      reasonCategory: 'preceding_work',
      titleEn: `${title} ${String(blockers)}`,
      locationId: LOCATION,
      impactLevel: 'high',
      neededBy: '2099-01-01',
      source: { kind: 'manual' },
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ blockerId: string }>().blockerId;
}

const pinBody = (sheet: Sheet, recordId: string, at = { x: 0.42, y: 0.31 }) => ({
  revisionId: sheet.revisionId,
  page: 1,
  ...at,
  recordType: 'blocker',
  recordId,
});

const pin = (who: Who, sheet: Sheet, recordId: string) =>
  call(who, 'POST', `${API}/drawings/${sheet.drawingId}/pins`, {
    body: pinBody(sheet, recordId),
  });

async function pinned(sheet: Sheet, title = 'Scaffold'): Promise<Pin> {
  const response = await pin('main', sheet, await raise(title));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Pin>();
}

const onSheet = (who: Who | Member, sheet: Sheet, query = '') =>
  call(who, 'GET', `${API}/drawings/${sheet.drawingId}/revisions/${sheet.revisionId}/pins${query}`);

const pinsOf = async (who: Who, sheet: Sheet, query = ''): Promise<readonly Pin[]> => {
  const response = await onSheet(who, sheet, query);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<PinPage>().data;
};

const ofRecord = (who: Who, recordId: string) =>
  call(who, 'GET', `${API}/pins?recordType=blocker&recordId=${recordId}`);

/** The answer without what differs on every request. */
const answer = (response: { statusCode: number; body: string }) => {
  const {
    requestId: _request,
    instance: _instance,
    ...rest
  } = JSON.parse(response.body) as Record<string, unknown>;
  return { status: response.statusCode, ...rest };
};

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR1')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work under way', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  database = fixture.createAppDatabase(4);
  app = await startAuthApp({}, undefined, database);
  const seat = seatsOn(run, TENANT);
  const members: Partial<Record<Who, Member>> = {};
  for (const who of Object.keys(CAST) as Who[]) members[who] = await join(who, seat);
  cast = members as Record<Who, Member>;
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, sort_order,
        created_by, updated_by)
     values ($1, $2, $3, 'plot', 'PLOT', 'Plot', '/PLOT', 0, 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, cast.main.userId],
  );
}, 180_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('who sees a pin', () => {
  let sheet: Sheet;
  let shown: Pin;

  beforeAll(async () => {
    sheet = await publishedSheet();
    shown = await pinned(sheet);
  });

  it('tells it to who may read the record, at the place it was put', async () => {
    for (const who of ['main', 'blocking', 'consultant'] as const) {
      const [first] = await pinsOf(who, sheet);
      expect(first, who).toMatchObject({
        id: shown.id,
        x: 0.42,
        y: 0.31,
        page: 1,
        status: 'placed',
        record: { type: 'blocker', closed: false },
      });
      expect(first?.mayChange, who).toBe(who === 'main');
      const list = await ofRecord(who, shown.record.id);
      expect(list.json<PinPage>().data.map((row) => row.id)).toEqual([shown.id]);
    }
  });

  it.each(['outsider', 'author'] as const)(
    'gives %s, who may not read the record, the answer of a pin that does not exist',
    async (who) => {
      expect(await pinsOf(who, sheet)).toEqual([]);
      const unknown = randomUUID();
      const list = await ofRecord(who, shown.record.id);
      expect(list.json()).toEqual((await ofRecord(who, unknown)).json());

      const remove = (id: string) =>
        call(who, 'DELETE', `${API}/drawings/${sheet.drawingId}/pins/${id}`, { ifMatch: 1 });
      const move = (id: string) =>
        call(who, 'PUT', `${API}/drawings/${sheet.drawingId}/pins/${id}/placement`, {
          ifMatch: 1,
          body: { revisionId: sheet.revisionId, page: 1, x: 0.1, y: 0.1 },
        });
      expect(answer(await remove(shown.id))).toEqual(answer(await remove(unknown)));
      expect(answer(await move(shown.id))).toEqual(answer(await move(unknown)));
    },
  );

  it('refuses a pin on a record the caller may not read as on one that does not exist', async () => {
    const real = await pin('outsider', sheet, shown.record.id);
    const unknown = await pin('outsider', sheet, randomUUID());

    expect(answer(real)).toEqual(answer(unknown));
    expect(real.json()).toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
  });

  it('cuts a page after hidden pins are gone, so a page says nothing of them', async () => {
    const two = await publishedSheet();
    await pinned(two, 'First');
    await pinned(two, 'Second');

    const theirs = (await onSheet('outsider', two, '?limit=1')).json<PinPage>();
    expect(theirs).toEqual({ data: [], page: { limit: 1, nextCursor: null }, mayAdd: true });

    const first = (await onSheet('main', two, '?limit=1')).json<PinPage>();
    const rest = (
      await onSheet('main', two, `?limit=1&cursor=${String(first.page.nextCursor)}`)
    ).json<PinPage>();
    expect(new Set([...first.data, ...rest.data].map((row) => row.id)).size).toBe(2);
    expect(rest.page.nextCursor).toBeNull();
  });

  it('shows nothing of a sheet to a company that was not given the revision', async () => {
    const late = await join('consultant', seatsOn(run, TENANT));

    const list = await onSheet(late, sheet);
    const of = await call(
      late,
      'GET',
      `${API}/pins?recordType=blocker&recordId=${shown.record.id}`,
    );

    expect(list.statusCode, list.body).toBe(404);
    expect(of.json<PinPage>().data).toEqual([]);
  });

  it('leaves out a closed record unless it is asked for', async () => {
    const own = await publishedSheet();
    const closed = await pinned(own, 'Done');
    await run(
      `update blockers set status = 'closed', closed_at = now(), closed_by = $2,
         resolved_at = now(), resolved_by = $2, resolution_basis = 'blocking_org'
       where id = $1`,
      [closed.record.id, cast.main.userId],
    );

    expect(await pinsOf('main', own)).toEqual([]);
    expect(await pinsOf('main', own, '?includeClosed=true')).toMatchObject([
      { id: closed.id, record: { closed: true } },
    ]);
  });
});

describe('what the database holds by itself', () => {
  const as = (who: Who) => ({
    tenantId: TENANT,
    projectId: PROJECT,
    partyOrgId: cast[who].organisationId,
  });

  it('gives a company without the revision no place, and nobody a pin in another name', async () => {
    const sheet = await publishedSheet();
    const target = await pinned(sheet, 'Guarded');
    const stranger = await join('consultant', seatsOn(run, TENANT));
    const places = (orgId: string) =>
      database.withScope({ ...as('main'), partyOrgId: orgId }, async (tx) => {
        const rows = await tx.execute(
          sql`select id from drawing_pin_placements where pin_id = ${target.id}`,
        );
        return rows.rows.length;
      });

    expect(await places(cast.consultant.organisationId)).toBe(1);
    expect(await places(stranger.organisationId)).toBe(0);
    const rows = (orgId: string) =>
      database.withScope({ ...as('main'), partyOrgId: orgId }, async (tx) => {
        const found = await tx.execute(sql`select id from drawing_pins where id = ${target.id}`);
        return found.rows.length;
      });
    expect(await rows(cast.consultant.organisationId)).toBe(1);
    // Not even which record is pinned, without a revision of the drawing.
    expect(await rows(stranger.organisationId)).toBe(0);
    const forged = database.withScope(as('outsider'), (tx) =>
      tx.execute(sql`insert into drawing_pins
          (id, tenant_id, project_id, drawing_id, subject_type, subject_id, owner_org_id,
           created_by)
        values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${sheet.drawingId}, 'blocker',
          ${randomUUID()}, ${cast.main.organisationId}, ${cast.outsider.userId})`),
    );
    await expect(forged).rejects.toMatchObject({
      cause: { message: expect.stringContaining('pin_owner_insert') as string },
    });
  });
});

describe('the register with the measuring job', () => {
  it('shares a revision again after it was taken back to work in progress', async () => {
    const response = await call('author', 'POST', `${API}/drawings`, {
      body: { titleEn: 'Roof', disciplineCode: 'ARC', drawingType: 'shop_drawing' },
    });
    const drawingId = response.json<{ id: string }>().id;
    const revisionId = await revise(drawingId);
    const url = `${API}/drawings/${drawingId}/revisions/${revisionId}`;

    const back = await call('author', 'POST', `${url}/withdraw-to-wip`, {
      body: {},
      ifMatch: 2,
    });
    const again = await call('author', 'POST', `${url}/share`, {
      body: { recipientOrgIds: [cast.main.organisationId] },
      ifMatch: 3,
    });

    expect(back.statusCode, back.body).toBe(200);
    expect(again.statusCode, again.body).toBe(200);
    expect(await measured(revisionId)).toBe('applied');
  });

  it.each([1e12, 0, Number.NaN])(
    'ends the job for a page of an absurd size (%s), and keeps no size',
    async (side) => {
      const sheet = await publishedSheet();
      const next = await revise(sheet.drawingId, [{ width: side, height: 100 }]);

      expect(await measured(next)).toBe('applied');

      const kept = await run(`select 1 from drawing_revision_sheets where revision_id = $1`, [
        next,
      ]);
      expect(kept.rows).toHaveLength(0);
    },
  );
});

describe('placing and changing', () => {
  let sheet: Sheet;

  beforeAll(async () => {
    sheet = await publishedSheet();
  });

  const change = (who: Who, target: Pin, x: number, ifMatch: number) =>
    call(who, 'PUT', `${API}/drawings/${sheet.drawingId}/pins/${target.id}/placement`, {
      ifMatch,
      body: { revisionId: sheet.revisionId, page: 1, x, y: 0.5 },
    });

  it('pins a record once on a drawing, and replays the same request', async () => {
    const id = await raise('Once');
    const key = randomUUID();
    const send = () =>
      call('main', 'POST', `${API}/drawings/${sheet.drawingId}/pins`, {
        key,
        body: pinBody(sheet, id),
      });

    const first = await send();
    const replay = await send();
    const again = await pin('main', sheet, id);

    expect(first.statusCode, first.body).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(first.json());
    expect(again.json()).toMatchObject({ status: 422, code: 'PIN_ALREADY_PLACED' });
  });

  it('is moved by the company that placed it, at the version it read', async () => {
    const target = await pinned(sheet, 'Move');

    const other = await change('blocking', target, 0.2, 1);
    const moved = await change('main', target, 0.2, 1);
    const stale = await change('main', target, 0.3, 1);

    expect(other.statusCode, other.body).toBe(403);
    expect(moved.json()).toMatchObject({ x: 0.2, y: 0.5, rowVersion: 2, status: 'placed' });
    expect(stale.json()).toMatchObject({ status: 409, code: 'STALE_VERSION' });
  });

  it('lets only a party to the blocker pin it, not who merely oversees it', async () => {
    const theirs = await raise('Between others', { by: 'blocking', against: 'outsider' });

    const main = await pin('main', sheet, theirs);

    // The main contractor reads every blocker and may place pins, and is no party to this one.
    expect(main.statusCode, main.body).toBe(403);
  });

  it('lets the company asked to clear the blocker pin it, and no consultant', async () => {
    const id = await raise('Party');

    const overseeing = await pin('consultant', sheet, id);
    const party = await pin('blocking', sheet, id);

    expect(overseeing.statusCode, overseeing.body).toBe(403);
    expect(party.statusCode, party.body).toBe(201);
  });

  it('is removed, after which the record may be pinned again', async () => {
    const target = await pinned(sheet, 'Gone');
    const url = `${API}/drawings/${sheet.drawingId}/pins/${target.id}`;

    const removed = await call('main', 'DELETE', url, { ifMatch: 1 });

    expect(removed.statusCode, removed.body).toBe(200);
    expect((await pinsOf('main', sheet)).map((row) => row.id)).not.toContain(target.id);
    expect((await pin('main', sheet, target.record.id)).statusCode).toBe(201);
  });

  it('goes on the current published revision only', async () => {
    const id = await raise('Old');
    const next = await revise(sheet.drawingId);

    const onDraft = await pin('main', { ...sheet, revisionId: next }, id);

    // Shared with the main contractor for review, and not published yet.
    expect(onDraft.json()).toMatchObject({ status: 422, code: 'PIN_NOT_CURRENT_REVISION' });
  });
});

describe('what the sheet offers', () => {
  /** The sheets are drawn for ARC. */
  const limitTo = (who: Who, disciplines: 'all' | readonly string[]) =>
    run(
      `update project_member_roles set abac_conditions = $2
        where project_member_id in (select id from project_members where participant_id = $1)`,
      [cast[who].participantId, JSON.stringify({ disciplines, locations: 'all' })],
    );
  const offered = async (who: Who, sheet: Sheet) => {
    const response = await onSheet(who, sheet);
    expect(response.statusCode, response.body).toBe(200);
    const { mayAdd, data } = response.json<SheetPinPage>();
    return { mayAdd, mayChange: data.map((row) => row.mayChange) };
  };

  it('offers a pin, and a change, only where the role reaches the drawing', async () => {
    const sheet = await publishedSheet();
    await pinned(sheet);
    const another = await raise('Another');
    expect(await offered('main', sheet)).toEqual({ mayAdd: true, mayChange: [true] });
    expect(await offered('consultant', sheet)).toEqual({ mayAdd: false, mayChange: [false] });

    await limitTo('main', ['MEP']);
    try {
      expect(await offered('main', sheet)).toEqual({ mayAdd: false, mayChange: [false] });
      // What is not offered is not taken either.
      const refused = await pin('main', sheet, another);
      expect([403, 404], refused.body).toContain(refused.statusCode);
    } finally {
      await limitTo('main', 'all');
    }
  });
});

describe('a new revision', () => {
  /** A published, measured drawing with one pin, and its next revision, shared. */
  async function nextRevision(title: string, pages: readonly Page[] = [A1]) {
    const sheet = await publishedSheet();
    await measured(sheet.revisionId);
    const target = await pinned(sheet, title);
    const next = { ...sheet, revisionId: await revise(sheet.drawingId, pages) };
    return { sheet, target, next };
  }

  const confirm = (next: Sheet, target: Pin, ifMatch: number) =>
    call('main', 'PUT', `${API}/drawings/${next.drawingId}/pins/${target.id}/placement`, {
      ifMatch,
      body: { revisionId: next.revisionId, page: 1, x: target.x, y: target.y },
    });

  it('carries a pin at publish when both sheets were measured and agree', async () => {
    const { sheet, target, next } = await nextRevision('Same');
    expect(await measured(next.revisionId)).toBe('applied');

    await publish(next);

    expect(await pinsOf('main', next)).toMatchObject([
      { id: target.id, x: 0.42, y: 0.31, status: 'carried' },
    ]);
    expect(await pinsOf('outsider', next)).toEqual([]);
    // The revision before keeps its pin as it was.
    expect(await pinsOf('main', sheet)).toMatchObject([{ status: 'placed' }]);
  });

  it('settles a waiting pin when the measurement comes after the publish', async () => {
    const { next } = await nextRevision('Late');
    await publish(next);
    expect(await pinsOf('main', next)).toMatchObject([{ status: 'needs_review' }]);

    await measured(next.revisionId);

    expect(await pinsOf('main', next)).toMatchObject([{ status: 'carried' }]);
  });

  it('measures the revision in use too, when it was never measured', async () => {
    const sheet = await publishedSheet();
    await pinned(sheet, 'Older than the job');
    const next = { ...sheet, revisionId: await revise(sheet.drawingId) };

    await measured(next.revisionId);
    await publish(next);

    expect(await pinsOf('main', next)).toMatchObject([{ status: 'carried' }]);
  });

  it('asks a person when the file cannot be read, and takes the answer', async () => {
    const { target, next } = await nextRevision('Broken');
    expect(await measured(next.revisionId, 'SOURCE_UNREADABLE')).toBe('applied');
    await publish(next);
    expect(await pinsOf('main', next)).toMatchObject([{ status: 'needs_review' }]);

    const confirmed = await confirm(next, target, 1);

    expect(confirmed.json()).toMatchObject({ status: 'carried', rowVersion: 2 });
  });

  it('counts a confirmation as carried when the job was quicker than the person', async () => {
    const { target, next } = await nextRevision('Raced');
    await publish(next);
    await measured(next.revisionId);

    const confirmed = await confirm(next, target, 1);

    expect(confirmed.json()).toMatchObject({ status: 'carried' });
  });

  it('leaves a pin that a person has moved as they put it', async () => {
    const { target, next } = await nextRevision('Moved');
    await publish(next);
    await confirm(next, { ...target, x: 0.6 }, 1);

    await measured(next.revisionId);

    expect(await pinsOf('main', next)).toMatchObject([{ x: 0.6, status: 'placed' }]);
  });

  it('does not carry on a sheet of another size, and keeps waiting after that', async () => {
    const { sheet, next } = await nextRevision('Larger', [A0]);
    await measured(next.revisionId);
    await publish(next);
    expect(await pinsOf('main', next)).toMatchObject([{ status: 'needs_review' }]);
    const third = { ...sheet, revisionId: await revise(sheet.drawingId, [A0]) };

    // Published first, so it is the settling that must not take a waiting place as known.
    await publish(third);
    await measured(third.revisionId);

    expect(await pinsOf('main', third)).toMatchObject([{ status: 'needs_review' }]);
  });

  it('refuses a pin on a page the measured file does not have', async () => {
    const sheet = await publishedSheet();
    await measured(sheet.revisionId);

    const response = await call('main', 'POST', `${API}/drawings/${sheet.drawingId}/pins`, {
      body: { ...pinBody(sheet, await raise('Page two')), page: 2 },
    });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('tries again when the measuring was interrupted', async () => {
    const { next } = await nextRevision('Stopped');

    await expect(measured(next.revisionId, 'INTERRUPTED')).rejects.toThrow();

    expect(await measured(next.revisionId)).toBe('applied');
  });
});
