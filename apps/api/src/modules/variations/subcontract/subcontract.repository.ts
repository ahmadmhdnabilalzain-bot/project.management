import type { EditSubcontractVariation, SubcontractVariationStatus } from '@pm/contracts';
import { and, asc, eq, gt, or, sql, type SQL } from 'drizzle-orm';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { subcontractVariation } from './persistence/schema.js';

export type StoredSubcontractVariation = typeof subcontractVariation.$inferSelect;
export type NewSubcontractVariation = typeof subcontractVariation.$inferInsert;

const byId = (contractId: string, id: string) =>
  and(eq(subcontractVariation.contractId, contractId), eq(subcontractVariation.id, id));

export async function findSubcontractVariation(
  tx: TenantTransaction,
  contractId: string,
  id: string,
  { lock = false } = {},
): Promise<StoredSubcontractVariation | undefined> {
  const query = tx.select().from(subcontractVariation).where(byId(contractId, id));
  const [found] = lock ? await query.for('update') : await query;
  return found;
}

/** For the engine, which knows a record by its id alone. Row security still applies. */
export async function findSubcontractVariationById(
  tx: TenantTransaction,
  id: string,
  { lock = false } = {},
): Promise<StoredSubcontractVariation | undefined> {
  const query = tx.select().from(subcontractVariation).where(eq(subcontractVariation.id, id));
  const [found] = lock ? await query.for('update') : await query;
  return found;
}

/** Oldest first. Microseconds are kept: a rounded position would repeat rows. */
export function listSubcontractVariationRows(
  tx: TenantTransaction,
  contractId: string,
  after: InstantPosition | undefined,
  limit: number,
): Promise<{ readonly row: StoredSubcontractVariation; readonly position: string }[]> {
  const { createdAt, id } = subcontractVariation;
  const later: SQL | undefined =
    after === undefined
      ? undefined
      : or(
          gt(createdAt, sql`${after.at}::timestamptz`),
          and(eq(createdAt, sql`${after.at}::timestamptz`), gt(id, after.id)),
        );
  return tx
    .select({ row: subcontractVariation, position: exactInstant(createdAt) })
    .from(subcontractVariation)
    .where(and(eq(subcontractVariation.contractId, contractId), later))
    .orderBy(asc(createdAt), asc(id))
    .limit(limit);
}

export async function insertSubcontractVariation(
  tx: TenantTransaction,
  values: NewSubcontractVariation,
): Promise<StoredSubcontractVariation> {
  const [stored] = await tx.insert(subcontractVariation).values(values).returning();
  if (stored === undefined) throw new Error('An inserted row is always returned.');
  return stored;
}

/** Its words and days while it may be edited, or where its rounds have taken it. */
export type SubcontractVariationChange =
  | (EditSubcontractVariation & { readonly editedBy?: string[] })
  | {
      readonly status?: SubcontractVariationStatus;
      readonly ref?: string;
      readonly workflowInstanceId?: string;
    };

/** `undefined` when the row moved on since it was read, or row security refuses the caller. */
export async function updateSubcontractVariation(
  tx: TenantTransaction,
  { id, rowVersion }: Pick<StoredSubcontractVariation, 'id' | 'rowVersion'>,
  values: SubcontractVariationChange,
): Promise<StoredSubcontractVariation | undefined> {
  const [stored] = await tx
    .update(subcontractVariation)
    .set({
      ...values,
      updatedAt: sql`now()`,
      rowVersion: sql`${subcontractVariation.rowVersion} + 1`,
    })
    // The version as well as the lock: a change never lands on a row its author did not read.
    .where(and(eq(subcontractVariation.id, id), eq(subcontractVariation.rowVersion, rowVersion)))
    .returning();
  return stored;
}
