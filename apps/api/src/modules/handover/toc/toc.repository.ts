import { projects } from '../../../platform/database/schema/index.js';
/** Reads and locks of the certificate. Writes live with the use case that makes them. */
import { and, asc, desc, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { toc, tocOutstandingItem } from '../persistence/toc-schema.js';

export type StoredToc = typeof toc.$inferSelect;
export type StoredOutstanding = typeof tocOutstandingItem.$inferSelect;

export async function findToc(
  tx: TenantTransaction,
  id: string,
  { lock = false }: { readonly lock?: boolean } = {},
): Promise<StoredToc | undefined> {
  const query = tx.select().from(toc).where(eq(toc.id, id));
  const [row] = lock ? await query.for('update') : await query;
  return row;
}

export function listTocs(tx: TenantTransaction, limit: number): Promise<StoredToc[]> {
  return tx.select().from(toc).orderBy(desc(toc.createdAt), desc(toc.id)).limit(limit);
}

/** The schedule of one round: the later snapshot where the certificate was signed. */
export async function outstandingOf(
  tx: TenantTransaction,
  tocId: string,
  roundNo: number,
): Promise<StoredOutstanding[]> {
  const rows = await tx
    .select()
    .from(tocOutstandingItem)
    .where(and(eq(tocOutstandingItem.tocId, tocId), eq(tocOutstandingItem.roundNo, roundNo)))
    .orderBy(asc(tocOutstandingItem.recordRef));
  const latest = Math.max(0, ...rows.map((row) => row.snapshotNo));
  return rows.filter((row) => row.snapshotNo === latest);
}

/** When the project's first record was written. Nothing of the project is older. */
export async function firstRecordAt(tx: TenantTransaction, projectId: string): Promise<Date> {
  const [row] = await tx
    .select({ createdAt: projects.createdAt })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (row === undefined) throw new Error(`Project ${projectId} cannot be read.`);
  return row.createdAt;
}

/** Whether the taking-over certificate of the works is issued. */
export async function worksTakenOver(tx: TenantTransaction): Promise<boolean> {
  const rows = await tx
    .select({ id: toc.id })
    .from(toc)
    .where(eq(toc.status, 'certified'))
    .limit(1);
  return rows.length > 0;
}
