import type { CreateSubmittalRequest, ListSubmittalsQuery } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { InstantPosition } from '../../src/platform/http/cursor/instant-position.js';
import { SubmittalDraftService } from '../../src/modules/document-control/submittals/submittal-draft.service.js';
import { SubmittalCommands } from '../../src/modules/document-control/submittals/submittal.commands.js';
import type { SubmittalAccess } from '../../src/modules/document-control/submittals/submittal.model.js';
import type { SubmittalCaller } from '../../src/modules/document-control/submittals/submittal.model.js';
import { SubmittalRepository } from '../../src/modules/document-control/submittals/submittal.repository.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { IdempotencyService } from '../../src/platform/idempotency/index.js';
import { appoint } from '../support/appoint.js';
import { type GrantsFixture, IDS, startGrantsFixture } from '../grants/grants-fixture.js';
import {
  toSubmittalDetail,
  toSubmittalResponse,
} from '../../src/modules/document-control/submittals/submittal.mapper.js';

// Drafts and the register against the real database: row security, grants, idempotency and
// concurrency work together. Policy decisions are tested in `submittal.access.test.ts`.

const HANDLER = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1';
const IDENTITY = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2';
const silent = { info: () => undefined, warn: () => undefined };

let fixture: GrantsFixture;
let drafts: SubmittalDraftService;
let commands: SubmittalCommands;
let now = Date.parse('2026-12-01T08:00:00.000Z');

beforeAll(async () => {
  fixture = await startGrantsFixture();
  const admin = fixture.postgres.adminPool;
  await admin.query(
    `insert into identity (identity_id, issuer, subject) values ($1, 'test', 'handler')`,
    [IDENTITY],
  );
  await admin.query(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, 'Handler')`,
    [HANDLER, IDS.tenantA, IDENTITY],
  );
  const clock = { now: () => new Date((now += 1000)) };
  drafts = new SubmittalDraftService(
    fixture.database,
    new SubmittalRepository(),
    fixture.grants,
    new AuditWriter(),
    clock,
    silent,
    { decisionsOf: () => Promise.resolve([]) },
  );
  const never = () => Promise.reject(new Error('Drafts are never sent here.'));
  commands = new SubmittalCommands(
    drafts,
    new IdempotencyService(fixture.database, silent),
    { submitIn: never, assertMaySubmit: never },
    { assertMay: never, recallIn: never, withdrawIn: never, startRevisionIn: never },
    { askAgain: never },
    { forSubmit: never },
  );
});

afterAll(async () => {
  await fixture.stop();
});

const everything: SubmittalAccess = {
  mayView: () => true,
  mayCreate: () => true,
  mayEdit: () => true,
  maySubmit: () => true,
  mayClose: () => true,
  mayDecide: () => true,
};
const contractor: SubmittalCaller = {
  tenantId: IDS.tenantA,
  userId: HANDLER,
  orgId: IDS.contractor,
};
const consultant = { ...contractor, orgId: IDS.consultant };

const create = (
  titleEn: string,
  extra: Partial<CreateSubmittalRequest> = {},
  keyHeader = `"${titleEn.replaceAll(/[^A-Za-z0-9]/g, '-').padEnd(16, '-')}"`,
) =>
  commands.create({
    caller: contractor,
    projectId: IDS.projectA1,
    access: everything,
    keyHeader,
    body: { kind: 'mas', titleEn, ...extra },
  });

const list = (caller: SubmittalCaller, limit = 50, after?: InstantPosition, access = everything) =>
  drafts.list(caller, IDS.projectA1, access, { limit }, after);

describe('submittal drafts', () => {
  it('creates a draft once for one key, without a number, held by the creator alone', async () => {
    const first = await create('Tiles');
    const again = await create('Tiles');

    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ ref: null, state: 'draft', revisionNo: 1, rowVersion: 1 });
    expect(again.body.id).toBe(first.body.id);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect((await list(contractor)).items.map((item) => item.titleEn)).toEqual(['Tiles']);
    expect((await list(consultant)).items).toEqual([]);
    await expect(
      drafts.get(consultant, IDS.projectA1, everything, first.body.id),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('changes a draft at the version read, and refuses a stale one', async () => {
    const { body } = await create('Paint');
    const edit = (rowVersion: number, titleEn: string) =>
      drafts.update(contractor, IDS.projectA1, everything, body.id, rowVersion, { titleEn });

    const changed = await edit(body.rowVersion, 'Paint, matt');

    expect(changed).toMatchObject({ titleEn: 'Paint, matt', rowVersion: 2 });
    await expect(edit(body.rowVersion, 'Paint, gloss')).rejects.toMatchObject({ status: 409 });
  });

  it('refuses a change to a record that is no longer a draft', async () => {
    const { body } = await create('Doors');
    await fixture.postgres.adminPool.query(
      `update submittal_revisions set state = 'in_review' where submittal_id = $1`,
      [body.id],
    );

    await expect(
      drafts.update(contractor, IDS.projectA1, everything, body.id, 2, { titleEn: 'New' }),
    ).rejects.toMatchObject({ code: 'RECORD_STATE_INVALID', status: 422 });
  });

  it('refuses a reference to something outside the project, and keeps nothing', async () => {
    const before = await list(contractor);

    await expect(
      commands.create({
        caller: contractor,
        projectId: IDS.projectA1,
        access: everything,
        keyHeader: '"outside-the-project"',
        body: { kind: 'mas', titleEn: 'Glass', subcontractorOrganisationId: IDS.outsider },
      }),
    ).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });
    expect((await list(contractor)).items).toHaveLength(before.items.length);
  });

  it('pages newest first without repeating or skipping, hidden rows included', async () => {
    const all = (await list(contractor)).items.map((item) => item.id);
    const hidden = all[1];
    const some: SubmittalAccess = {
      ...everything,
      mayView: (record) => record.id !== hidden,
    };

    const seen: string[] = [];
    let cursor: InstantPosition | undefined;
    do {
      const page = await list(contractor, 1, cursor, some);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.next ?? undefined;
    } while (cursor !== undefined);

    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(seen).toEqual(all.filter((id) => id !== hidden));
  });

  it('skips no submittal when several share one millisecond of the database clock', async () => {
    for (const title of ['Instant one', 'Instant two', 'Instant three']) await create(title);
    await fixture.postgres.adminPool.query(
      `update submittals set created_at = '2026-01-05 10:00:00.123456+00'`,
    );
    const all = (await list(contractor, 200)).items.map((item) => item.id);

    const seen: string[] = [];
    let cursor: InstantPosition | undefined;
    do {
      const page = await list(contractor, 1, cursor);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.next ?? undefined;
    } while (cursor !== undefined && seen.length <= all.length);

    expect(seen).toEqual(all);
  });

  /** Grants the consultant the submittal and, unless told otherwise, its first revision. */
  async function shareWithConsultant(submittalId: string, withRevision = true): Promise<void> {
    await fixture.asParty(IDS.contractor, async (tx) => {
      const first = await tx.execute<{ id: string }>(
        sql`select id from submittal_revisions where submittal_id = ${submittalId} and revision_no = 1`,
      );
      for (const [type, id] of [
        ['submittal', submittalId],
        ...(withRevision ? [['submittal_revision', first.rows[0]?.id]] : []),
      ]) {
        await tx.execute(
          sql`select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${IDS.consultant}::uuid, 'reviewer')`,
        );
      }
    });
  }

  it('shows a reviewer the revision they were given, unmoved by a newer draft', async () => {
    const { body } = await create('Stone');
    await fixture.postgres.adminPool.query(
      `update submittal_revisions set state = 'in_review' where submittal_id = $1`,
      [body.id],
    );
    await shareWithConsultant(body.id);
    const seenBy = (caller: SubmittalCaller) =>
      drafts.get(caller, IDS.projectA1, everything, body.id);
    const before = await seenBy(consultant);
    // What the consultant is sent: the detail, its register row and a search for the newer title.
    const answerTo = async (caller: SubmittalCaller) => {
      const viewer = { caller, access: everything };
      const rows = await Promise.all(
        [{}, { q: 'Stone' }, { q: 'revised' }, { 'filter[disciplineCode]': ['MEP'] }].map(
          async (query) =>
            (
              await drafts.list(caller, IDS.projectA1, everything, { limit: 50, ...query })
            ).items.map((item) => toSubmittalResponse(item, viewer)),
        ),
      );
      return JSON.stringify([toSubmittalDetail(await seenBy(caller), viewer), rows]);
    };
    const answered = await answerTo(consultant);
    const second = randomUUID();
    await fixture.asParty(IDS.contractor, async (tx) => {
      await tx.execute(sql`
        insert into submittal_revisions (id, tenant_id, project_id, owner_org_id, submittal_id,
          revision_no, title_en, discipline_code, row_version)
        values (${second}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${body.id},
          2, 'Stone, revised', 'MEP', 3)`);
      await tx.execute(
        sql`select pm_grants.grant_record_access('submittal_revision', ${second}::uuid, ${IDS.contractor}::uuid, 'originator')`,
      );
    });

    expect(await seenBy(consultant)).toEqual(before);
    // Byte for byte, as the consultant is answered: the detail, its row and a search.
    expect(await answerTo(consultant)).toBe(answered);
    expect(before).toMatchObject({ revisionNo: 1, state: 'in_review', disciplineCode: null });
    expect(await seenBy(contractor)).toMatchObject({
      revisionNo: 2,
      state: 'draft',
      titleEn: 'Stone, revised',
      disciplineCode: 'MEP',
    });
    const inState = async (caller: SubmittalCaller, state: 'draft' | 'in_review') =>
      (
        await drafts.list(caller, IDS.projectA1, everything, {
          limit: 50,
          'filter[state]': [state],
        })
      ).items.map((item) => item.id);
    expect(await inState(consultant, 'in_review')).toContain(body.id);
    expect(await inState(consultant, 'draft')).not.toContain(body.id);
  });

  it('narrows the register by discipline, several states and a search that takes % literally', async () => {
    const civil = await create('Narrow 100% cotton', { disciplineCode: 'CIV' });
    const other = await create('Narrow 1000 cotton', { disciplineCode: 'MEP' });
    const found = async (query: Partial<ListSubmittalsQuery>) =>
      (await drafts.list(contractor, IDS.projectA1, everything, { limit: 50, ...query })).items.map(
        (item) => item.id,
      );

    expect(await found({ q: '100%' })).toEqual([civil.body.id]);
    expect(await found({ q: 'narrow', 'filter[disciplineCode]': ['MEP', 'ARC'] })).toEqual([
      other.body.id,
    ]);
    expect(await found({ q: 'narrow', 'filter[state]': ['draft', 'approved'] })).toHaveLength(2);
    expect(await found({ q: 'narrow', 'filter[state]': ['approved'] })).toEqual([]);
    expect(await found({ q: 'narrow', 'filter[kind]': ['shop_drawing'] })).toEqual([]);
  });

  it('gives no sign of a matching record the caller may not view', async () => {
    const shown = await create('Probe shown');
    const hidden = await create('Probe hidden', { disciplineCode: 'MEP' });
    const narrow: SubmittalAccess = {
      ...everything,
      mayView: (record) => record.id !== hidden.body.id,
    };
    const search = (q: string) => drafts.list(contractor, IDS.projectA1, narrow, { limit: 1, q });

    // The hidden record is newer, so it is read first; neither a page nor a cursor may show it.
    await expect(search('Probe')).resolves.toMatchObject({
      items: [{ id: shown.body.id }],
      next: null,
    });
    await expect(search('Probe hidden')).resolves.toEqual({ items: [], next: null });
  });

  it('answers "waiting on us" with nothing while no chain has started', async () => {
    await create('Never sent');

    await expect(
      drafts.list(contractor, IDS.projectA1, everything, {
        limit: 50,
        'filter[waitingOn]': 'me',
      }),
    ).resolves.toEqual({ items: [], next: null });
  });

  it('pages past records with no readable revision, in the middle and at the end', async () => {
    const titles = ['Readable-1', 'Hidden-1', 'Readable-2', 'Hidden-2'];
    const ids: string[] = [];
    for (const title of titles) ids.push((await create(title)).body.id);
    for (const [index, id] of ids.entries()) {
      await shareWithConsultant(id, titles[index]?.startsWith('Readable'));
    }

    const seen: string[] = [];
    let cursor: InstantPosition | undefined;
    do {
      const page = await list(consultant, 1, cursor);
      expect(page.items).toHaveLength(1);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.next ?? undefined;
    } while (cursor !== undefined);

    expect(seen).toEqual(expect.arrayContaining([ids[0], ids[2]]));
    expect(seen).not.toContain(ids[1]);
    expect(seen).not.toContain(ids[3]);
  });

  it('refuses to clear the last title', async () => {
    const { body } = await create('OnlyTitle');

    await expect(
      drafts.update(contractor, IDS.projectA1, everything, body.id, 1, { titleEn: null }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      drafts.update(contractor, IDS.projectA1, everything, body.id, 1, {
        titleEn: null,
        titleAr: 'عنوان',
      }),
    ).resolves.toMatchObject({ titleEn: null, titleAr: 'عنوان' });
  });

  it('names only a subcontractor the company appointed as doing the work', async () => {
    const withWorker = (org: string) =>
      commands.create({
        caller: contractor,
        projectId: IDS.projectA1,
        access: everything,
        keyHeader: `"worker-${org}"`,
        body: { kind: 'mas', titleEn: 'Worker', subcontractorOrganisationId: org },
      });

    for (const org of [IDS.client, IDS.consultant, IDS.subcontractor]) {
      await expect(withWorker(org)).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });
    }
    await appoint(fixture.postgres.adminPool, IDS.contractor, IDS.subcontractor);
    await expect(
      commands.create({
        caller: contractor,
        projectId: IDS.projectA1,
        access: everything,
        keyHeader: '"worker-appointed"',
        body: { kind: 'mas', titleEn: 'Worker', subcontractorOrganisationId: IDS.subcontractor },
      }),
    ).resolves.toMatchObject({ status: 201 });
  });

  it('reads on past hidden rows to the end of the register, however many batches', async () => {
    const oldest = await create('Deep-shown');
    for (const title of ['Deep-1', 'Deep-2', 'Deep-3']) await create(title);
    const only: SubmittalAccess = {
      ...everything,
      mayView: (record) => record.id === oldest.body.id,
    };
    const readPage: SubmittalRepository['page'] = Reflect.get(
      SubmittalRepository.prototype,
      'page',
    );
    const oneRowBatches = vi
      .spyOn(SubmittalRepository.prototype, 'page')
      .mockImplementation(function (this: SubmittalRepository, tx, projectId, filter) {
        return readPage.call(this, tx, projectId, { ...filter, limit: 1 });
      });

    await expect(
      drafts.list(contractor, IDS.projectA1, only, { limit: 1, q: 'Deep' }),
    ).resolves.toMatchObject({ items: [{ id: oldest.body.id }], next: null });
    expect(oneRowBatches.mock.calls.length).toBeGreaterThanOrEqual(4);
    oneRowBatches.mockRestore();
  });
});
