import { and, asc, desc, eq, gt, ilike, or, sql, type SQL } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { participants } from '../../../platform/database/schema/participants.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import type { DrawingType } from './drawings.schema.js';
import { drawingRevisions, drawings } from './drawings.schema.js';
import type { Container } from './drawing-rules.js';

/**
 * The register's queries. Every method runs in the caller's `withScope` transaction, so row
 * security limits each one to the tenant and project, and revisions to what the company holds.
 */

export type RevisionRow = typeof drawingRevisions.$inferSelect;
type DrawingInsert = typeof drawings.$inferInsert;
type RevisionInsert = typeof drawingRevisions.$inferInsert;

export interface DrawingFilter {
  readonly disciplineCode?: string | undefined;
  readonly drawingType?: DrawingType | undefined;
  readonly container?: Container | undefined;
  readonly locationNodeId?: string | undefined;
  readonly q?: string | undefined;
  /** The number after which the page starts. */
  readonly after?: string | undefined;
  readonly limit: number;
}

const drawingWithOriginator = {
  drawing: drawings,
  originatorName: organisations.legalNameEn,
  current: {
    id: drawingRevisions.id,
    code: drawingRevisions.code,
    statusCode: drawingRevisions.statusCode,
    publishedAt: drawingRevisions.publishedAt,
  },
};

/** `%`, `_` and `\` typed by a person are text, not wildcards. */
const containing = (words: string): string => `%${words.replaceAll(/[\\%_]/g, '\\$&')}%`;

function selectDrawings(tx: TenantTransaction) {
  return tx
    .select(drawingWithOriginator)
    .from(drawings)
    .innerJoin(
      organisations,
      and(eq(organisations.tenantId, drawings.tenantId), eq(organisations.id, drawings.ownerOrgId)),
    )
    .leftJoin(
      drawingRevisions,
      and(
        eq(drawingRevisions.tenantId, drawings.tenantId),
        eq(drawingRevisions.id, drawings.currentPublishedRevisionId),
      ),
    )
    .$dynamic();
}

export type DrawingRecord = Awaited<ReturnType<typeof listDrawings>>[number];

export async function listDrawings(tx: TenantTransaction, filter: DrawingFilter) {
  const wanted: (SQL | undefined)[] = [
    filter.disciplineCode === undefined
      ? undefined
      : eq(drawings.disciplineCode, filter.disciplineCode),
    filter.drawingType === undefined ? undefined : eq(drawings.drawingType, filter.drawingType),
    filter.locationNodeId === undefined
      ? undefined
      : eq(drawings.locationNodeId, filter.locationNodeId),
    // A revision the company holds no grant on is not there for this query either.
    filter.container === undefined
      ? undefined
      : sql`exists (select 1 from drawing_revisions r where r.tenant_id = ${drawings.tenantId}
          and r.drawing_id = ${drawings.id} and r.container = ${filter.container})`,
    filter.q === undefined
      ? undefined
      : or(
          ilike(drawings.ref, containing(filter.q)),
          ilike(drawings.titleEn, containing(filter.q)),
          ilike(drawings.titleAr, containing(filter.q)),
        ),
    filter.after === undefined ? undefined : gt(drawings.ref, filter.after),
  ];
  return selectDrawings(tx)
    .where(and(...wanted))
    .orderBy(asc(drawings.ref))
    .limit(filter.limit);
}

export async function findDrawing(tx: TenantTransaction, id: string) {
  const rows = await selectDrawings(tx).where(eq(drawings.id, id));
  return rows[0];
}

/** Locks the register row, so two changes to one drawing run one after the other. */
export async function lockDrawing(tx: TenantTransaction, id: string) {
  const rows = await tx.select().from(drawings).where(eq(drawings.id, id)).for('update');
  return rows[0];
}

export async function insertDrawing(tx: TenantTransaction, row: DrawingInsert): Promise<void> {
  await tx.insert(drawings).values(row);
}

export async function setCurrentRevision(
  tx: TenantTransaction,
  drawingId: string,
  revisionId: string | null,
  userId: string,
): Promise<void> {
  await tx
    .update(drawings)
    .set({
      currentPublishedRevisionId: revisionId,
      version: sql`${drawings.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: userId,
    })
    .where(eq(drawings.id, drawingId));
}

export async function listRevisions(tx: TenantTransaction, drawingId: string) {
  return tx
    .select()
    .from(drawingRevisions)
    .where(eq(drawingRevisions.drawingId, drawingId))
    .orderBy(desc(drawingRevisions.seq));
}

/** No `RETURNING`: the row is hidden from its own inserter until the originator grant exists. */
export async function insertRevision(tx: TenantTransaction, row: RevisionInsert): Promise<void> {
  await tx.insert(drawingRevisions).values(row);
}

export async function updateRevision(
  tx: TenantTransaction,
  id: string,
  changes: Partial<RevisionInsert>,
  userId: string,
): Promise<void> {
  await tx
    .update(drawingRevisions)
    .set({
      ...changes,
      version: sql`${drawingRevisions.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: userId,
    })
    .where(eq(drawingRevisions.id, id));
}

/** True while the company is an active or suspended participant of the project: it may read. */
export async function takesPart(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.organisationId, orgId),
        sql`${participants.status} in ('active', 'suspended')`,
        sql`${participants.deletedAt} is null`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** The companies of the project that have a login: only they can be granted a record. */
export async function companiesWithLogin(
  tx: TenantTransaction,
  projectId: string,
): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ orgId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.accessMode, 'user'),
        sql`${participants.status} in ('active', 'suspended')`,
        sql`${participants.deletedAt} is null`,
      ),
    );
  return rows.map((row) => row.orgId);
}

/** The companies that hold a grant on a record the caller holds too. */
export async function holders(
  tx: TenantTransaction,
  recordType: string,
  recordId: string,
): Promise<string[]> {
  const rows = await tx
    .select({ orgId: recordPartyGrant.orgId })
    .from(recordPartyGrant)
    .where(
      and(eq(recordPartyGrant.recordType, recordType), eq(recordPartyGrant.recordId, recordId)),
    );
  return rows.map((row) => row.orgId);
}
