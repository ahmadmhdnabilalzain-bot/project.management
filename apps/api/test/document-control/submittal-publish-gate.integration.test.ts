import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { approvedSubmittalBehind } from '../../src/modules/document-control/submittals/drawing-approval.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { sha256Of, storeDrawingFile } from '../support/drawing-files.js';
import { IDS } from '../grants/grants-fixture.js';
import { actors, fixture, silent, startSubmitFixture } from './submittal-submit.fixture.js';

beforeAll(async () => {
  await startSubmitFixture();
  // Drawings are construction work here; the service is the register's own.
  drawings = new DrawingService(
    fixture.database,
    new NumberingService(silent),
    fixture.grants,
    new AuditWriter(),
    new RecordFileLinks(new InMemoryObjectStorage(), 60),
    approvedSubmittalBehind,
  );
});

afterAll(async () => {
  await fixture.stop();
});

const grant = (tx: TenantTransaction, type: string, id: string, orgId: string) =>
  tx.execute(sql`
    select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${orgId}::uuid, 'originator')`);

/** A submittal revision of the contractor in `state`, with its grants. Returns the revision id. */
async function submittalRevision(kind: 'mas' | 'shop_drawing', state = 'draft'): Promise<string> {
  const [submittalId, revisionId] = [randomUUID(), randomUUID()];
  const submitted = state === 'draft' ? null : actors.engineer.userId;
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`
      insert into submittals (id, tenant_id, project_id, owner_org_id, kind, handler_user_id)
      values (${submittalId}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${kind},
        ${actors.engineer.userId})`);
    await tx.execute(sql`
      insert into submittal_revisions (id, tenant_id, project_id, owner_org_id, submittal_id,
        revision_no, title_en, state, submitted_at, created_by)
      values (${revisionId}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${submittalId},
        1, 'Grid', ${state}, case when ${submitted}::uuid is null then null else now() end,
        ${actors.engineer.userId})`);
    await grant(tx, 'submittal', submittalId, IDS.contractor);
    await grant(tx, 'submittal_revision', revisionId, IDS.contractor);
  });
  return revisionId;
}

let drawings: DrawingService;

const contractor = () => ({
  tenantId: IDS.tenantA,
  projectId: IDS.projectA1,
  userId: actors.engineer.userId,
  orgId: IDS.contractor,
});

/** A shop drawing of the contractor with its number from the register. */
const shopDrawing = () =>
  drawings.create(contractor(), {
    titleEn: 'Grid',
    disciplineCode: 'ARC',
    drawingType: 'shop_drawing',
  });

const revise = (drawingId: string, sourceSubmittalRevisionId?: string) =>
  drawings.createRevision(contractor(), drawingId, {
    reasonForIssue: 'First issue',
    ...(sourceSubmittalRevisionId === undefined ? {} : { sourceSubmittalRevisionId }),
  });

/** The submittal gets its reviewed drawing and then stands in `state`. */
async function reviewed(revisionId: string, sha256: string, state: string): Promise<void> {
  const admin = fixture.postgres.adminPool;
  const id = randomUUID();
  await admin.query(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'grid.pdf', 'application/pdf', 2048, $7)`,
    [
      id,
      IDS.tenantA,
      IDS.projectA1,
      revisionId,
      IDS.contractor,
      actors.engineer.userId,
      `test/protected-${id}`,
    ],
  );
  await admin.query(
    `update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`,
    [id, sha256],
  );
  await admin.query(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  await admin.query(
    `insert into submittal_files (tenant_id, project_id, submittal_revision_id, attachment_id,
       role, created_by)
     values ($1, $2, $3, $4, 'primary', $5)`,
    [IDS.tenantA, IDS.projectA1, revisionId, id, actors.engineer.userId],
  );
  await admin.query(
    `update submittal_revisions
        set state = $2, submitted_at = case when $2 = 'draft' then null else now() end
      where id = $1`,
    [revisionId, state],
  );
}

/**
 * A sheet with a scanned file, shared with the consultant and ready to publish. Its submittal, when
 * it names one, reviewed `sameFile` bytes and stands in `state`.
 */
async function shared(submittal?: { state: string; sameFile?: boolean }) {
  const source =
    submittal === undefined ? undefined : await submittalRevision('shop_drawing', 'draft');
  const drawing = await shopDrawing();
  const revision = await revise(drawing.id, source);
  const fileId = await storeDrawingFile(fixture.postgres.adminPool, {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: actors.engineer.userId,
    orgId: IDS.contractor,
    revisionId: revision.id,
  });
  if (source !== undefined && submittal !== undefined) {
    const bytes = submittal.sameFile === false ? 'f'.repeat(64) : sha256Of(fileId);
    await reviewed(source, bytes, submittal.state);
  }
  const moved = await drawings.move(
    contractor(),
    drawing.id,
    revision.id,
    'share',
    revision.rowVersion,
    { recipientOrgIds: [IDS.consultant] },
  );
  const publish = () =>
    drawings.move(contractor(), drawing.id, revision.id, 'publish', moved.rowVersion, {});
  return { drawing, revision, publish };
}

const CLOSED = { code: 'RESUBMISSION_ACTIONS_OPEN' };

describe('publishing a shop drawing', () => {
  it('waits for the submittal it names to be approved', async () => {
    for (const state of ['draft', 'in_review', 'approved_with_comments', 'returned']) {
      const { publish } = await shared({ state });

      await expect(publish(), state).rejects.toMatchObject(CLOSED);
    }
    const { publish } = await shared({ state: 'approved' });

    await expect(publish()).resolves.toMatchObject({ container: 'published' });
  });

  it('takes no approval of a file other than the one it publishes', async () => {
    const { publish } = await shared({ state: 'approved', sameFile: false });

    await expect(publish()).rejects.toMatchObject(CLOSED);
  });

  it('stays closed for a sheet that names no submittal', async () => {
    const { publish } = await shared();

    await expect(publish()).rejects.toMatchObject(CLOSED);
  });

  it('takes no submittal of another kind, and none that does not exist', async () => {
    const material = await submittalRevision('mas', 'approved');
    const drawing = await shopDrawing();

    for (const source of [material, randomUUID()]) {
      await expect(revise(drawing.id, source)).rejects.toMatchObject({
        code: 'REFERENCE_INVALID',
      });
    }
  });

  it('keeps what a sheet answers', async () => {
    const source = await submittalRevision('shop_drawing', 'approved');
    const { revision } = await shared();

    await expect(
      fixture.postgres.adminPool.query(
        `update drawing_revisions set source_submittal_revision_id = $2 where id = $1`,
        [revision.id, source],
      ),
    ).rejects.toThrow(/cannot change/);
  });
});
