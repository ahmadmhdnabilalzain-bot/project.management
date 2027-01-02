import { and, asc, eq, gt, isNull, lte } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { modelElementLinks } from './model-links.schema.js';

export type ModelLinkRow = typeof modelElementLinks.$inferSelect;

/** The only reader and writer of the element links. Which record may be told is the service's. */
const links = modelElementLinks;
const live = isNull(links.removedAt);

/** The live links made on this place in the drawing or an earlier one, in id order. */
export function upTo(
  tx: TenantTransaction,
  drawingId: string,
  revisionSeq: number,
  { elementId, after }: { elementId?: string | undefined; after?: string | undefined },
): Promise<ModelLinkRow[]> {
  return tx
    .select()
    .from(links)
    .where(
      and(
        eq(links.drawingId, drawingId),
        lte(links.revisionSeq, revisionSeq),
        live,
        elementId === undefined ? undefined : eq(links.elementId, elementId),
        after === undefined ? undefined : gt(links.id, after),
      ),
    )
    .orderBy(asc(links.id));
}

export async function insert(
  tx: TenantTransaction,
  link: typeof modelElementLinks.$inferInsert,
): Promise<ModelLinkRow> {
  const [row] = await tx.insert(links).values(link).returning();
  if (row === undefined) throw new Error('The model link insert returned no row.');
  return row;
}

export async function lock(
  tx: TenantTransaction,
  drawingId: string,
  linkId: string,
): Promise<ModelLinkRow | undefined> {
  const [row] = await tx
    .select()
    .from(links)
    .where(and(eq(links.id, linkId), eq(links.drawingId, drawingId), live))
    .for('update');
  return row;
}

export async function markRemoved(
  tx: TenantTransaction,
  link: ModelLinkRow,
  removedBy: string,
): Promise<void> {
  await tx
    .update(links)
    .set({ removedAt: new Date(), removedBy, rowVersion: link.rowVersion + 1 })
    .where(eq(links.id, link.id));
}
