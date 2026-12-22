import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SubmittalDraftService } from '../../src/modules/document-control/submittals/submittal-draft.service.js';
import { SubmittalCommands } from '../../src/modules/document-control/submittals/submittal.commands.js';
import type { SubmittalAccess } from '../../src/modules/document-control/submittals/submittal.model.js';
import type { SubmittalCaller } from '../../src/modules/document-control/submittals/submittal.model.js';
import { SubmittalRepository } from '../../src/modules/document-control/submittals/submittal.repository.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { IdempotencyService } from '../../src/platform/idempotency/index.js';
import { type GrantsFixture, IDS, startGrantsFixture } from '../grants/grants-fixture.js';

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
  );
  commands = new SubmittalCommands(drafts, new IdempotencyService(fixture.database, silent));
});

afterAll(async () => {
  await fixture.stop();
});

const everything: SubmittalAccess = {
  mayView: () => true,
  mayCreate: () => true,
  mayEdit: () => true,
};
const contractor: SubmittalCaller = {
  tenantId: IDS.tenantA,
  userId: HANDLER,
  orgId: IDS.contractor,
};
const consultant = { ...contractor, orgId: IDS.consultant };

const create = (titleEn: string, keyHeader = `"${titleEn.padEnd(16, '-')}"`) =>
  commands.create({
    caller: contractor,
    projectId: IDS.projectA1,
    access: everything,
    keyHeader,
    body: { kind: 'mas', titleEn },
  });

const list = (caller: SubmittalCaller, limit = 50, cursor?: string, access = everything) =>
  drafts.list(caller, IDS.projectA1, access, { limit, ...(cursor ? { cursor } : {}) });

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
      `update submittals set state = 'in_review' where id = $1`,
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
    let cursor: string | undefined;
    do {
      const page = await list(contractor, 1, cursor, some);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);

    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(seen).toEqual(all.filter((id) => id !== hidden));
  });

  it('shows a reviewer the last revision they were given, not a newer draft', async () => {
    const { body } = await create('Stone');
    await fixture.asParty(IDS.contractor, async (tx) => {
      const first = await tx.execute<{ id: string }>(
        sql`select id from submittal_revisions where submittal_id = ${body.id}`,
      );
      for (const [type, id] of [
        ['submittal', body.id],
        ['submittal_revision', first.rows[0]?.id],
      ]) {
        await tx.execute(
          sql`select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${IDS.consultant}::uuid, 'reviewer')`,
        );
      }
    });
    await fixture.asParty(IDS.contractor, async (tx) => {
      const id = '12121212-1212-4121-8121-121212121212';
      await tx.execute(sql`
        insert into submittal_revisions (id, tenant_id, project_id, owner_org_id, submittal_id, revision_no, title_en)
        values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${body.id}, 2, 'Stone, revised')`);
      await tx.execute(
        sql`select pm_grants.grant_record_access('submittal_revision', ${id}::uuid, ${IDS.contractor}::uuid, 'originator')`,
      );
    });

    const seenBy = async (caller: SubmittalCaller) =>
      drafts.get(caller, IDS.projectA1, everything, body.id);

    expect(await seenBy(consultant)).toMatchObject({ revisionNo: 1, titleEn: 'Stone' });
    expect(await seenBy(contractor)).toMatchObject({ revisionNo: 2, titleEn: 'Stone, revised' });
  });
});
