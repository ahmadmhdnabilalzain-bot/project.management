/** The statements of the register. Row security decides which rows each company is given. */
import type { VariationListQuery } from '@pm/contracts';
import { and, asc, eq, gt, isNull, or, sql, type SQL } from 'drizzle-orm';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import { locationNodes } from '../../platform/database/schema/project-structure.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { variation } from './persistence/schema.js';

export type StoredVariation = typeof variation.$inferSelect;
export type NewVariation = typeof variation.$inferInsert;
export type VariationChange = Partial<NewVariation>;

/** Whether the project has this place and it is still in use. */
export async function locationExists(
  tx: TenantTransaction,
  projectId: string,
  locationNodeId: string,
): Promise<boolean> {
  const [found] = await tx
    .select({ id: locationNodes.id })
    .from(locationNodes)
    .where(
      and(
        eq(locationNodes.id, locationNodeId),
        eq(locationNodes.projectId, projectId),
        isNull(locationNodes.deletedAt),
      ),
    );
  return found !== undefined;
}

export async function findVariation(
  tx: TenantTransaction,
  id: string,
  { lock = false } = {},
): Promise<StoredVariation | undefined> {
  const query = tx.select().from(variation).where(eq(variation.id, id));
  // A row the caller may read and not change is not lockable: `for update` would hide it.
  const [found] = lock ? await query.for('update') : await query;
  return found;
}

export type ListFilter = Pick<VariationListQuery, 'status' | 'cause' | 'contractId' | 'hasCost'>;

/** Oldest first. Microseconds are kept: a rounded position would repeat rows. */
export function listVariationRows(
  tx: TenantTransaction,
  filter: ListFilter,
  after: InstantPosition | undefined,
  limit: number,
): Promise<{ readonly row: StoredVariation; readonly position: string }[]> {
  const conditions: (SQL | undefined)[] = [
    filter.status === undefined ? undefined : eq(variation.status, filter.status),
    filter.cause === undefined ? undefined : eq(variation.cause, filter.cause),
    filter.contractId === undefined ? undefined : eq(variation.contractId, filter.contractId),
    filter.hasCost === undefined ? undefined : eq(variation.hasCost, filter.hasCost),
    after === undefined
      ? undefined
      : or(
          gt(variation.createdAt, sql`${after.at}::timestamptz`),
          and(eq(variation.createdAt, sql`${after.at}::timestamptz`), gt(variation.id, after.id)),
        ),
  ];
  return tx
    .select({ row: variation, position: exactInstant(variation.createdAt) })
    .from(variation)
    .where(and(...conditions))
    .orderBy(asc(variation.createdAt), asc(variation.id))
    .limit(limit);
}

export async function insertVariation(
  tx: TenantTransaction,
  values: NewVariation,
): Promise<StoredVariation> {
  const [stored] = await tx.insert(variation).values(values).returning();
  if (stored === undefined) throw new Error('An inserted variation is always returned.');
  return stored;
}

/** Writes the change and counts the version up. The caller holds the row's lock. */
export async function updateVariation(
  tx: TenantTransaction,
  id: string,
  change: VariationChange,
): Promise<StoredVariation> {
  const [stored] = await tx
    .update(variation)
    .set({ ...change, rowVersion: sql`${variation.rowVersion} + 1`, updatedAt: sql`now()` })
    .where(eq(variation.id, id))
    .returning();
  if (stored === undefined) throw new Error('A locked variation is always updated.');
  return stored;
}
