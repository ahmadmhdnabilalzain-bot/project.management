import { and, asc, eq, sql } from 'drizzle-orm';
import { drawingStamps, organisations, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type StampRow = typeof drawingStamps.$inferSelect;

/** Everything of a row but its picture. */
const listed = {
  id: drawingStamps.id,
  orgId: drawingStamps.orgId,
  stampId: drawingStamps.stampId,
  purpose: drawingStamps.purpose,
  pageNo: drawingStamps.pageNo,
  x: drawingStamps.x,
  y: drawingStamps.y,
  width: drawingStamps.width,
  height: drawingStamps.height,
  appliedAt: drawingStamps.appliedAt,
  companyName: organisations.legalNameEn,
  appliedBy: users.displayName,
};

const withNames = (tx: TenantTransaction) =>
  tx
    .select(listed)
    .from(drawingStamps)
    .innerJoin(organisations, eq(organisations.id, drawingStamps.orgId))
    .innerJoin(users, eq(users.id, drawingStamps.appliedBy));

export type ListedStamp = Awaited<ReturnType<typeof withNames>>[number];

export function listStamps(tx: TenantTransaction, revisionId: string): Promise<ListedStamp[]> {
  return withNames(tx)
    .where(eq(drawingStamps.revisionId, revisionId))
    .orderBy(asc(drawingStamps.appliedAt), asc(drawingStamps.id));
}

export async function findStamp(
  tx: TenantTransaction,
  revisionId: string,
  id: string,
): Promise<StampRow | undefined> {
  const [row] = await tx
    .select()
    .from(drawingStamps)
    .where(and(eq(drawingStamps.revisionId, revisionId), eq(drawingStamps.id, id)));
  return row;
}

/** What the print copy draws: the stamps placed on the very bytes being printed. */
export function stampsToPrint(
  tx: TenantTransaction,
  revisionId: string,
  sourceSha256: string,
): Promise<StampRow[]> {
  return tx
    .select()
    .from(drawingStamps)
    .where(
      and(eq(drawingStamps.revisionId, revisionId), eq(drawingStamps.sourceSha256, sourceSha256)),
    )
    .orderBy(asc(drawingStamps.appliedAt), asc(drawingStamps.id));
}

/** One placing at a time on a revision, so that two stamps cannot take one place. */
export async function lockPlacing(tx: TenantTransaction, revisionId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${revisionId}::text, 12))`);
}

export async function insertStamp(
  tx: TenantTransaction,
  row: typeof drawingStamps.$inferInsert,
): Promise<string> {
  const [added] = await tx.insert(drawingStamps).values(row).returning({ id: drawingStamps.id });
  if (added === undefined) throw new Error('A stamp was placed and no row came back.');
  return added.id;
}
