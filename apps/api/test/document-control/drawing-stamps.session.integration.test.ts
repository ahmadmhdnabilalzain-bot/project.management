import { randomUUID } from 'node:crypto';
import { createCanvas } from '@napi-rs/canvas';
import type { DrawingStampList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { printBusy } from '../../src/modules/document-control/register/drawing.errors.js';
import { PRINT_COMPOSITOR } from '../../src/modules/document-control/register/print-compositor.js';
import { PRINT_SLOTS } from '../../src/modules/document-control/register/print-slots.js';
import { INK_PROBE } from '../../src/modules/document-control/stamps/ink-probe.token.js';
import type { Database } from '../../src/platform/database/database.js';
import { createInkProbe } from '../../src/platform/documents/ocr/index.js';
import { createOverlayCompositor } from '../../src/platform/documents/overlay/sandbox.js';
import { InMemoryObjectStorage, ObjectStorage } from '../../src/platform/storage/index.js';
import {
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { type Issued, issuedDrawings, type SignedIn } from '../support/issued-drawing.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { buildPageRenderer } from '../support/ocr-build.js';
import { buildCompositor } from '../support/overlay-build.js';
import { seenText } from '../support/overlay-fixtures.js';
import { seatsOn } from '../support/seats.js';

/**
 * A company stamp placed by hand, for signed-in browsers: the person, the company, the stamp and
 * the revision are all checked by the server, on the real file, under the real policies.
 */

const TENANT = randomUUID();
const PROJECT = randomUUID();
const storage = new InMemoryObjectStorage();
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let database: Database;
let people: ReturnType<typeof seatsOn>;
/** Whether the line for reading and drawing files is full. */
let busy = false;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const { signedIn, post, issued } = issuedDrawings({
  tenantId: TENANT,
  projectId: PROJECT,
  storage,
  started: () => ({ fixture, app, database, people }),
});

/** Signed in a moment ago with a password, as placing a stamp asks. */
const fresh = (role?: string) =>
  signedIn(role, { acr: 'pm-password', authTime: Math.floor(Date.now() / 1000) });

/** The places of the framed sheet (842x595, frame from 57,35 to 777,495 from the top left). */
const EMPTY = { page: 1, x: 0.3, y: 0.3 };
const ELSEWHERE = { page: 1, x: 0.6, y: 0.5 };
const ON_THE_FRAME = { page: 1, x: 0.05, y: 0.3 };

function picture(): Buffer {
  const canvas = createCanvas(100, 80);
  const pen = canvas.getContext('2d');
  pen.strokeStyle = '#123a7a';
  pen.lineWidth = 6;
  pen.strokeRect(3, 3, 94, 74);
  return canvas.toBuffer('image/png');
}

interface Stamped {
  readonly stampId: string;
}

/** A stamp of the person's company, in use, that the person may apply unless told otherwise. */
async function stampOf(
  { person }: SignedIn,
  options: {
    status?: string;
    signatory?: boolean;
    textEn?: string;
    revoked?: 'asked' | 'version';
  } = {},
): Promise<Stamped> {
  const stampId = randomUUID();
  const owner = [TENANT, person.organisationId];
  await run(
    `insert into org_stamp (id, tenant_id, owner_org_id, purpose, name, status, created_by)
     values ($1, $2, $3, 'submission', 'Submission stamp', $4, $5)`,
    [stampId, ...owner, options.status ?? 'active', person.userId],
  );
  await run(
    `insert into org_stamp_version (tenant_id, owner_org_id, stamp_id, version_no, image,
       image_sha256, text_en, text_ar, created_by)
     values ($1, $2, $3, 1, $4, encode(sha256($4), 'hex'), $5, 'ختم', $6)`,
    [...owner, stampId, picture(), options.textEn ?? 'Alpha Contracting LLC', person.userId],
  );
  if (options.signatory !== false) {
    await run(
      `insert into org_stamp_signatory (tenant_id, owner_org_id, stamp_id, user_id, role_label,
         authorised_by)
       values ($1, $2, $3, $4, 'Document controller', $5)`,
      [...owner, stampId, person.userId, randomUUID()],
    );
  }
  if (options.revoked === 'asked') {
    await run(`update org_stamp set revoke_requested_by = $2 where id = $1`, [
      stampId,
      randomUUID(),
    ]);
  }
  if (options.revoked === 'version') {
    await run(
      `update org_stamp_version set status = 'revoked', revoke_reason = 'compromised',
         revoke_effective_from = now() where stamp_id = $1`,
      [stampId],
    );
  }
  return { stampId };
}

const stampsAt = (at: string) => `${at}/stamps`;

const place = (
  who: SignedIn,
  drawing: Issued,
  stamp: Stamped,
  where: { page: number; x: number; y: number } = EMPTY,
  headers: Record<string, string> = {},
) => post(who, stampsAt(drawing.at), { stampId: stamp.stampId, ...where }, headers);

const list = async (who: SignedIn, drawing: Issued) => {
  const answer = await who.browser.request('GET', stampsAt(drawing.at));
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<DrawingStampList>();
};

async function published() {
  const author = await fresh();
  const reviewer = await fresh();
  const drawing = await issued(author, reviewer);
  return { author, reviewer, drawing };
}

const rows = async (revisionId: string) =>
  (await run(`select * from drawing_stamps where revision_id = $1`, [revisionId])).rows;

const audited = async (revisionId: string) =>
  (
    await run(
      `select actor_id from audit_event
       where tenant_id = $1 and action = 'drawing_revision.stamped' and record_id = $2`,
      [TENANT, revisionId],
    )
  ).rows;

function refused(
  answer: { statusCode: number; body: string; json: () => unknown },
  status: number,
  code: string,
) {
  expect(answer.statusCode, answer.body).toBe(status);
  expect(answer.json()).toMatchObject({ code });
}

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
  const compositor = createOverlayCompositor({ entry: await buildCompositor('stamp-routes') });
  const probe = createInkProbe({ entry: await buildPageRenderer('stamp-routes') });
  app = await startAuthApp({}, undefined, database, [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
    builder.overrideProvider(PRINT_COMPOSITOR).useValue(compositor);
    builder.overrideProvider(INK_PROBE).useValue(probe);
    builder
      .overrideProvider(PRINT_SLOTS)
      .useValue(<T>(work: () => Promise<T>) => (busy ? Promise.reject(printBusy()) : work()));
  });
}, 300_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('placing a company stamp by hand', () => {
  it('puts it where the person chose and shows it to everyone who holds the drawing', async () => {
    const { author, reviewer, drawing } = await published();
    const stamp = await stampOf(author);
    expect((await list(author, drawing)).mine).toEqual([
      { stampId: stamp.stampId, name: 'Submission stamp', purpose: 'submission' },
    ]);

    const answer = await place(author, drawing, stamp);

    expect(answer.statusCode, answer.body).toBe(201);
    const [own] = (await list(author, drawing)).items;
    expect(own).toMatchObject({ page: 1, purpose: 'submission', appliedBy: expect.any(String) });
    expect(own?.x).toBeCloseTo(EMPTY.x);
    expect(own?.width).toBeCloseTo(128 / 842);
    expect(own?.height).toBeCloseTo(102 / 595);
    const theirs = await list(reviewer, drawing);
    expect(theirs.items).toHaveLength(1);
    expect(theirs.items[0]).toMatchObject({ companyName: own?.companyName, appliedBy: null });
    expect(theirs.mine).toEqual([]);
    const image = await reviewer.browser.request(
      'GET',
      `${stampsAt(drawing.at)}/${own?.id ?? ''}/image`,
    );
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.rawPayload.equals(picture())).toBe(true);
    expect(await audited(drawing.revisionId)).toEqual([{ actor_id: author.person.userId }]);
  });

  it('draws it on the copy printed afterwards', async () => {
    const { author, reviewer, drawing } = await published();
    const stamp = await stampOf(author, { textEn: 'Stamped By Alpha' });
    expect((await place(author, drawing, stamp)).statusCode).toBe(201);

    const printed = await reviewer.browser.request('GET', `${drawing.at}/print`);

    expect(printed.statusCode, printed.body).toBe(200);
    const text = (await seenText(new Uint8Array(printed.rawPayload))).map((t) => t.text).join(' ');
    expect(text).toContain('Stamped By Alpha');
  });

  it('answers a repeated request without placing twice', async () => {
    const { author, drawing } = await published();
    const stamp = await stampOf(author);
    const key = { 'idempotency-key': `"${randomUUID()}"` };

    const first = await place(author, drawing, stamp, EMPTY, key);
    const second = await place(author, drawing, stamp, EMPTY, key);

    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.json()).toEqual(first.json());
    expect(await rows(drawing.revisionId)).toHaveLength(1);
  });

  it('never covers what is drawn, leaves the sheet or lies on another stamp', async () => {
    const { author, reviewer, drawing } = await published();
    const mine = await stampOf(author);
    const theirs = await stampOf(reviewer);

    refused(await place(author, drawing, mine, ON_THE_FRAME), 422, 'STAMP_PLACE_TAKEN');
    refused(
      await place(author, drawing, mine, { page: 1, x: 0.95, y: 0.3 }),
      422,
      'STAMP_PLACE_TAKEN',
    );
    refused(await place(author, drawing, mine, { ...EMPTY, page: 2 }), 422, 'STAMP_PLACE_TAKEN');
    expect(await rows(drawing.revisionId)).toEqual([]);

    expect((await place(author, drawing, mine)).statusCode).toBe(201);
    const beside = { page: 1, x: EMPTY.x + 0.05, y: EMPTY.y + 0.05 };
    refused(await place(reviewer, drawing, theirs, beside), 422, 'STAMP_PLACE_TAKEN');
    refused(await place(author, drawing, mine, ELSEWHERE), 409, 'STAMP_ALREADY_PLACED');
    expect((await place(reviewer, drawing, theirs, ELSEWHERE)).statusCode).toBe(201);
  });

  it.each([
    ['is still a draft', { status: 'draft' }],
    ['somebody has asked to revoke', { revoked: 'asked' as const }],
    ['has its current version revoked', { revoked: 'version' as const }],
    ['the person may not apply', { signatory: false }],
  ])('refuses a stamp that %s', async (_why, options) => {
    const { author, drawing } = await published();
    const stamp = await stampOf(author, options);

    expect((await list(author, drawing)).mine).toEqual([]);
    refused(await place(author, drawing, stamp), 422, 'STAMP_STATE_INVALID');
    expect(await rows(drawing.revisionId)).toEqual([]);
  });

  it('refuses another company’s stamp, even to somebody who knows its id', async () => {
    const { author, reviewer, drawing } = await published();
    const theirs = await stampOf(reviewer);

    refused(await place(author, drawing, theirs), 422, 'STAMP_STATE_INVALID');
  });

  it('refuses a person without the permission, signatory or not', async () => {
    const author = await fresh();
    const viewer = await fresh('planner');
    const drawing = await issued(author, viewer);
    const stamp = await stampOf(viewer);

    expect((await list(viewer, drawing)).mine).toEqual([]);
    refused(await place(viewer, drawing, stamp), 403, 'FORBIDDEN');
  });

  it('asks for a fresh sign-in', async () => {
    const old = await signedIn(undefined, {
      acr: 'pm-password',
      authTime: Math.floor(Date.now() / 1000) - 3600,
    });
    const reviewer = await fresh();
    const drawing = await issued(old, reviewer);
    const stamp = await stampOf(old);

    refused(await place(old, drawing, stamp), 401, 'STEP_UP_REQUIRED');
    expect(await rows(drawing.revisionId)).toEqual([]);
  });

  it('takes a stamp only on the published revision', async () => {
    const author = await fresh();
    const reviewer = await fresh();
    const drawing = await issued(author, reviewer, { publish: false });
    const stamp = await stampOf(author);

    expect((await list(author, drawing)).mine).toEqual([]);
    refused(await place(author, drawing, stamp), 422, 'REVISION_STATE_INVALID');
  });

  it('shows nothing of a drawing to a company that does not hold it', async () => {
    const { drawing } = await published();
    const outsider = await fresh();
    const stamp = await stampOf(outsider);

    const listed = await outsider.browser.request('GET', stampsAt(drawing.at));
    expect(listed.statusCode).toBe(404);
    expect((await place(outsider, drawing, stamp)).statusCode).toBe(404);
  });

  /** Somebody else changes a thing and has not committed when the stamp is being placed. */
  async function behind(
    change: (query: (text: string) => Promise<unknown>) => Promise<void>,
    act: () => ReturnType<typeof place>,
  ) {
    const other = await fixture.adminPool.connect();
    try {
      await other.query('begin');
      await change((text) => other.query(text));
      const placing = act();
      await vi.waitFor(
        async () => {
          const waiting = await run(
            `select 1 from pg_stat_activity
             where datname = current_database() and wait_event_type = 'Lock'`,
          );
          expect(waiting.rowCount).toBeGreaterThan(0);
        },
        { timeout: 15_000, interval: 50 },
      );
      await other.query('commit');
      return await placing;
    } finally {
      await other.query('rollback');
      other.release();
    }
  }

  it('sees a signatory taken off while the stamp was being placed', async () => {
    const { author, drawing } = await published();
    const { stampId } = await stampOf(author);

    const answer = await behind(
      async (query) => {
        await query(`update org_stamp set row_version = row_version + 1 where id = '${stampId}'`);
        await query(
          `update org_stamp_signatory set valid_to = now(), removed_by = authorised_by
           where stamp_id = '${stampId}'`,
        );
      },
      () => place(author, drawing, { stampId }),
    );

    refused(answer, 422, 'STAMP_STATE_INVALID');
    expect(await rows(drawing.revisionId)).toEqual([]);
  });

  it('sees a drawing voided while the stamp was being placed', async () => {
    const { author, drawing } = await published();
    const stamp = await stampOf(author);

    const answer = await behind(
      async (query) => {
        await query(`update drawings set status = 'void' where id = '${drawing.drawingId}'`);
      },
      () => place(author, drawing, stamp),
    );

    refused(answer, 422, 'REVISION_STATE_INVALID');
    expect(await rows(drawing.revisionId)).toEqual([]);
  });

  it('refuses at once when too many files are already being drawn', async () => {
    const { author, drawing } = await published();
    const stamp = await stampOf(author);
    busy = true;
    try {
      const answer = await place(author, drawing, stamp);
      expect(answer.statusCode, answer.body).toBeGreaterThanOrEqual(429);
    } finally {
      busy = false;
    }
    expect(await rows(drawing.revisionId)).toEqual([]);
  });

  it('lets the application add a row in its own name and never change one', async () => {
    const { author, reviewer, drawing } = await published();
    const stamp = await stampOf(author);
    expect((await place(author, drawing, stamp)).statusCode).toBe(201);
    const as = (orgId: string, text: string) =>
      database.withScope({ tenantId: TENANT, projectId: PROJECT, partyOrgId: orgId }, (tx) =>
        tx.execute(text),
      );
    const own = author.person.organisationId;

    await expect(as(own, `update drawing_stamps set x = 0`)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
    await expect(as(own, `delete from drawing_stamps`)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
    const [row] = await rows(drawing.revisionId);
    const forged = `insert into drawing_stamps (tenant_id, project_id, revision_id, org_id,
        stamp_id, stamp_version_id, purpose, image, image_sha256, text_en, text_ar, source_sha256,
        page_no, x, y, width, height, applied_by)
      select tenant_id, project_id, revision_id, org_id, stamp_id, stamp_version_id, purpose,
        image, image_sha256, text_en, text_ar, source_sha256, 2, x, y, width, height, applied_by
      from drawing_stamps where id = '${String(row?.['id'])}'`;
    // Another company that holds the drawing reads the row and may not write one in its name.
    await expect(as(reviewer.person.organisationId, forged)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
  });
});
