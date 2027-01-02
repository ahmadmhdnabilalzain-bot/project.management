/** The statements of the record. Row security decides which rows each company is given. */
import type { EotClaimListQuery } from '@pm/contracts';
import { and, asc, eq, gt, inArray, or, sql, type SQL } from 'drizzle-orm';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { variation } from '../persistence/schema.js';
import { eotClaim, eotClaimVariationLink } from './persistence/schema.js';

export type StoredClaim = typeof eotClaim.$inferSelect;
export type ClaimChange = Partial<typeof eotClaim.$inferInsert>;
export type StoredLink = typeof eotClaimVariationLink.$inferSelect;

export async function findClaim(
  tx: TenantTransaction,
  id: string,
  { lock = false } = {},
): Promise<StoredClaim | undefined> {
  const query = tx.select().from(eotClaim).where(eq(eotClaim.id, id));
  // A row the caller may read and not change is not lockable: `for update` would hide it.
  const [found] = lock ? await query.for('update') : await query;
  return found;
}

export type ClaimFilter = Pick<EotClaimListQuery, 'status' | 'contractId'>;

/** Oldest first. Microseconds are kept: a rounded position would repeat rows. */
export function listClaimRows(
  tx: TenantTransaction,
  filter: ClaimFilter,
  after: InstantPosition | undefined,
  limit: number,
): Promise<{ readonly row: StoredClaim; readonly position: string }[]> {
  const conditions: (SQL | undefined)[] = [
    filter.status === undefined ? undefined : eq(eotClaim.status, filter.status),
    filter.contractId === undefined ? undefined : eq(eotClaim.contractId, filter.contractId),
    after === undefined
      ? undefined
      : or(
          gt(eotClaim.createdAt, sql`${after.at}::timestamptz`),
          and(eq(eotClaim.createdAt, sql`${after.at}::timestamptz`), gt(eotClaim.id, after.id)),
        ),
  ];
  return tx
    .select({ row: eotClaim, position: exactInstant(eotClaim.createdAt) })
    .from(eotClaim)
    .where(and(...conditions))
    .orderBy(asc(eotClaim.createdAt), asc(eotClaim.id))
    .limit(limit);
}

export async function insertClaim(
  tx: TenantTransaction,
  values: typeof eotClaim.$inferInsert,
): Promise<StoredClaim> {
  const [stored] = await tx.insert(eotClaim).values(values).returning();
  if (stored === undefined) throw new Error('An inserted claim is always returned.');
  return stored;
}

/** Writes the change and counts the version up. The caller holds the row's lock. */
export async function updateClaim(
  tx: TenantTransaction,
  id: string,
  change: ClaimChange,
): Promise<StoredClaim> {
  const [stored] = await tx
    .update(eotClaim)
    .set({ ...change, rowVersion: sql`${eotClaim.rowVersion} + 1`, updatedAt: sql`now()` })
    .where(eq(eotClaim.id, id))
    .returning();
  if (stored === undefined) throw new Error('A locked claim is always updated.');
  return stored;
}

export async function insertLinks(
  tx: TenantTransaction,
  values: (typeof eotClaimVariationLink.$inferInsert)[],
): Promise<void> {
  if (values.length > 0) await tx.insert(eotClaimVariationLink).values(values);
}

/** The links the caller is given: a link to a variation that is hidden from it is not among them. */
export function linksOf(tx: TenantTransaction, claimId: string): Promise<StoredLink[]> {
  return tx
    .select()
    .from(eotClaimVariationLink)
    .where(eq(eotClaimVariationLink.eotClaimId, claimId))
    .orderBy(asc(eotClaimVariationLink.createdAt), asc(eotClaimVariationLink.variationId));
}

/** What a claim needs to know of the variations it names. */
export function variationsNamed(tx: TenantTransaction, ids: readonly string[]) {
  return tx
    .select({
      id: variation.id,
      contractId: variation.contractId,
      status: variation.status,
      sharedAt: variation.sharedAt,
    })
    .from(variation)
    .where(inArray(variation.id, [...ids]));
}
