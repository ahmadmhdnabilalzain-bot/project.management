import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { participants } from '../../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type DemoSheet, demoDrawingSheet } from '../demo-sheets.js';
import { DEMO_DRAWINGS, type DemoDrawing } from './demo-drawings.js';
import type { DrawingCaller, DrawingService } from './drawing.service.js';
import { drawings } from './drawings.schema.js';

export { DEMO_DRAWINGS };

export interface DemoDrawingsContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** Who the register records as having done it. */
  readonly userId: string;
  /** Holds the drawings of every record-only company. */
  readonly mainContractorOrgId: string;
  /** Reviews what the contractor side shares. */
  readonly leadConsultantOrgId: string;
  /** Demo company reference to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
  /**
   * Puts the revision's example sheet on it, scanned, inside the transaction that creates it.
   * The runner reads it with `readDemoSheet` and uploads it as a user would.
   */
  readonly attachSheet: (
    tx: TenantTransaction,
    caller: DrawingCaller,
    revisionId: string,
    sheet: DemoSheet,
  ) => Promise<void>;
}

/**
 * Registers the demo drawings through the register's own use cases, so numbering, grants and the
 * file rules apply as for a user. Each drawing is one transaction, and one already there is left
 * alone, so running it again adds nothing and a failed run leaves no half-made drawing.
 */
export async function seedDemoDrawings(
  database: Pick<Database, 'withScope'>,
  service: DrawingService,
  context: DemoDrawingsContext,
): Promise<void> {
  const { tenantId, projectId, userId, mainContractorOrgId } = context;
  for (const demo of DEMO_DRAWINGS) {
    const company = context.organisationIds.get(demo.ownerCompany);
    if (company === undefined) {
      throw new Error(`Demo drawings: unknown organisation "${demo.ownerCompany}"`);
    }
    const orgId = await database.withScope(
      { tenantId, projectId, partyOrgId: mainContractorOrgId },
      async (tx) => ((await isRecordOnly(tx, projectId, company)) ? mainContractorOrgId : company),
    );
    await database.withScope({ tenantId, projectId, partyOrgId: orgId }, (tx) =>
      seedDrawing(tx, service, context, { tenantId, projectId, userId, orgId }, demo),
    );
  }
}

async function seedDrawing(
  tx: TenantTransaction,
  service: DrawingService,
  context: DemoDrawingsContext,
  caller: DrawingCaller,
  demo: DemoDrawing,
): Promise<void> {
  const [existing] = await tx
    .select({ id: drawings.id })
    .from(drawings)
    .where(
      and(
        eq(drawings.projectId, caller.projectId),
        eq(drawings.ownerOrgId, caller.orgId),
        eq(drawings.titleEn, demo.titleEn),
      ),
    );
  if (existing !== undefined) return;

  const { titleEn, disciplineCode, drawingType } = demo;
  const drawing = await service.create(caller, { titleEn, disciplineCode, drawingType }, tx);
  // The contractor's sheets go to the lead consultant; the consultant's go to the contractor.
  const reviewer =
    caller.orgId === context.leadConsultantOrgId
      ? context.mainContractorOrgId
      : context.leadConsultantOrgId;
  for (const [index, target] of demo.revisions.entries()) {
    const revision = await service.createRevision(
      caller,
      drawing.id,
      { reasonForIssue: index === 0 ? 'First issue' : 'Revised for coordination' },
      tx,
    );
    await context.attachSheet(tx, caller, revision.id, demoDrawingSheet(demo.number, index));
    const shared = await service.move(
      caller,
      drawing.id,
      revision.id,
      'share',
      revision.rowVersion,
      { recipientOrgIds: [reviewer] },
      tx,
    );
    if (target === 'published') {
      await service.move(caller, drawing.id, revision.id, 'publish', shared.rowVersion, {}, tx);
    }
  }
}

async function isRecordOnly(
  tx: TenantTransaction,
  projectId: string,
  organisationId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ accessMode: participants.accessMode })
    .from(participants)
    .where(
      and(eq(participants.projectId, projectId), eq(participants.organisationId, organisationId)),
    );
  if (rows.length === 0) {
    throw new Error(`Demo drawings: organisation ${organisationId} is not on the project`);
  }
  return rows.every((row) => row.accessMode === 'record_only');
}
