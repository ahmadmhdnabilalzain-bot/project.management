/** The statements of the deviation register and its cost rows. */
import type { DeviationCostInput, DeviationListQuery, DeviationStatus } from '@pm/contracts';
import { and, asc, eq, gt, inArray, notInArray, or, sql, type SQL } from 'drizzle-orm';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../../contracts/index.js';
import { statusesShownAs } from './domain/sight.js';
import { deviation, deviationCommercial } from './persistence/schema.js';

export type StoredDeviation = typeof deviation.$inferSelect;
export type NewDeviation = typeof deviation.$inferInsert;
export type StoredDeviationCost = typeof deviationCommercial.$inferSelect;

export async function findDeviation(
  tx: TenantTransaction,
  id: string,
  { lock = false } = {},
): Promise<StoredDeviation | undefined> {
  const query = tx.select().from(deviation).where(eq(deviation.id, id));
  // A row the caller may read and not change is not lockable: `for update` would hide it.
  const [found] = lock ? await query.for('update') : await query;
  return found;
}

export type DeviationFilter = Pick<
  DeviationListQuery,
  'status' | 'sourceKind' | 'severity' | 'category' | 'hasCost'
>;

/** The filters match what is shown, so that they tell an outsider no more than the record. */
function statusIs(status: DeviationStatus, whole: readonly string[] | undefined): SQL | undefined {
  if (whole === undefined) return eq(deviation.status, status);
  return or(
    and(inArray(deviation.contractId, [...whole]), eq(deviation.status, status)),
    and(
      notInArray(deviation.contractId, [...whole]),
      inArray(deviation.status, [...statusesShownAs(status)]),
    ),
  );
}

function costIs(hasCost: boolean, whole: readonly string[] | undefined): SQL | undefined {
  if (whole === undefined) return eq(deviation.hasCost, hasCost);
  return hasCost
    ? and(inArray(deviation.contractId, [...whole]), eq(deviation.hasCost, true))
    : or(notInArray(deviation.contractId, [...whole]), eq(deviation.hasCost, false));
}

/** Oldest first. Microseconds are kept: a rounded position would repeat rows. */
export function listDeviationRows(
  tx: TenantTransaction,
  filter: DeviationFilter,
  after: InstantPosition | undefined,
  limit: number,
  /** The contracts whose findings the caller is shown whole; all of them when not given. */
  whole?: readonly string[],
): Promise<{ readonly row: StoredDeviation; readonly position: string }[]> {
  const conditions: (SQL | undefined)[] = [
    filter.status === undefined ? undefined : statusIs(filter.status, whole),
    filter.sourceKind === undefined ? undefined : eq(deviation.sourceKind, filter.sourceKind),
    filter.severity === undefined ? undefined : eq(deviation.severity, filter.severity),
    filter.category === undefined ? undefined : eq(deviation.category, filter.category),
    filter.hasCost === undefined ? undefined : costIs(filter.hasCost, whole),
    after === undefined
      ? undefined
      : or(
          gt(deviation.createdAt, sql`${after.at}::timestamptz`),
          and(eq(deviation.createdAt, sql`${after.at}::timestamptz`), gt(deviation.id, after.id)),
        ),
  ];
  return tx
    .select({ row: deviation, position: exactInstant(deviation.createdAt) })
    .from(deviation)
    .where(and(...conditions))
    .orderBy(asc(deviation.createdAt), asc(deviation.id))
    .limit(limit);
}

export async function insertDeviation(
  tx: TenantTransaction,
  values: NewDeviation,
): Promise<StoredDeviation> {
  const [stored] = await tx.insert(deviation).values(values).returning();
  if (stored === undefined) throw new Error('An inserted deviation is always returned.');
  return stored;
}

/** Writes the change and counts the version up. The caller holds the row's lock. */
export async function updateDeviation(
  tx: TenantTransaction,
  id: string,
  change: Partial<NewDeviation>,
): Promise<StoredDeviation> {
  const [stored] = await tx
    .update(deviation)
    .set({ ...change, rowVersion: sql`${deviation.rowVersion} + 1`, updatedAt: sql`now()` })
    .where(eq(deviation.id, id))
    .returning();
  if (stored === undefined) throw new Error('A locked deviation is always updated.');
  return stored;
}

export async function findCost(
  tx: TenantTransaction,
  deviationId: string,
): Promise<StoredDeviationCost | undefined> {
  const [found] = await tx
    .select()
    .from(deviationCommercial)
    .where(eq(deviationCommercial.deviationId, deviationId));
  return found;
}

const costValues = (caller: ContractCaller, input: DeviationCostInput) => ({
  currency: input.currency,
  costImpactMinor: BigInt(input.costImpactMinor),
  contractorShareMinor:
    input.contractorShareMinor === null ? null : BigInt(input.contractorShareMinor),
  notes: input.notes,
  updatedByParticipantId: caller.participantId,
});

/** `undefined` when another request entered one first. */
export async function insertCost(
  tx: TenantTransaction,
  caller: ContractCaller,
  { id: deviationId, contractId }: StoredDeviation,
  input: DeviationCostInput,
): Promise<StoredDeviationCost | undefined> {
  const [stored] = await tx
    .insert(deviationCommercial)
    .values({
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      contractId,
      deviationId,
      ...costValues(caller, input),
    })
    .onConflictDoNothing()
    .returning();
  return stored;
}

/** `undefined` when the row moved on from `rowVersion`, or the caller may no longer write it. */
export async function updateCost(
  tx: TenantTransaction,
  caller: ContractCaller,
  deviationId: string,
  input: DeviationCostInput,
  rowVersion: number,
): Promise<StoredDeviationCost | undefined> {
  const [stored] = await tx
    .update(deviationCommercial)
    .set({
      ...costValues(caller, input),
      rowVersion: sql`${deviationCommercial.rowVersion} + 1`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(deviationCommercial.deviationId, deviationId),
        eq(deviationCommercial.rowVersion, rowVersion),
      ),
    )
    .returning();
  return stored;
}
