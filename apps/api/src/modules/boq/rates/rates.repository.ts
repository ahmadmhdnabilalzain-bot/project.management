/** Reads and writes build-ups. Nothing of one goes into a log, an audit entry or another answer. */
import type { BoqComponent } from '@pm/contracts';
import { asc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { redactedPriceError } from '../boq.errors.js';
import { boqRateBuildUp, boqRateComponent } from '../persistence/rate-schema.js';

export type BuildUpHead = Omit<typeof boqRateBuildUp.$inferInsert, 'rowVersion'>;
const CHUNK = 500;

export async function findBuildUp(tx: TenantTransaction, itemId: string) {
  const [head] = await tx.select().from(boqRateBuildUp).where(eq(boqRateBuildUp.itemId, itemId));
  if (head === undefined) return undefined;
  const components = await tx
    .select()
    .from(boqRateComponent)
    .where(eq(boqRateComponent.itemId, itemId))
    .orderBy(asc(boqRateComponent.position));
  return { head, components };
}

export async function removeBuildUp(tx: TenantTransaction, itemId: string): Promise<void> {
  // The components go with it.
  await tx.delete(boqRateBuildUp).where(eq(boqRateBuildUp.itemId, itemId));
}

/** The components are replaced as a whole; the head keeps its version count. */
export async function saveBuildUp(
  tx: TenantTransaction,
  head: BuildUpHead,
  components: readonly BoqComponent[],
): Promise<number> {
  const { itemId, tenantId, projectId, billId, ownerOrgId } = head;
  try {
    const [saved] = await tx
      .insert(boqRateBuildUp)
      .values(head)
      .onConflictDoUpdate({
        target: boqRateBuildUp.itemId,
        set: { updatedBy: head.updatedBy, updatedAt: head.updatedAt },
      })
      .returning({ rowVersion: boqRateBuildUp.rowVersion });
    await tx.delete(boqRateComponent).where(eq(boqRateComponent.itemId, itemId));
    await tx.insert(boqRateComponent).values(
      components.map((part, position) => ({
        id: randomUUID(),
        tenantId,
        projectId,
        billId,
        ownerOrgId,
        itemId,
        position,
        kind: part.kind,
        name: part.name,
        unit: part.unit,
        quantity: part.quantity,
        unitCostMinor: BigInt(part.unitCostMinor),
        upliftBp: part.upliftBp,
      })),
    );
    if (saved === undefined) throw new Error('The build-up was not stored.');
    return saved.rowVersion;
  } catch (error) {
    throw redactedPriceError(error);
  }
}

/** The build-ups of the items of a returned revision, copied to the items of the next one. */
export async function copyBuildUps(
  tx: TenantTransaction,
  newIdOf: ReadonlyMap<string, string>,
): Promise<void> {
  const ids = [...newIdOf.keys()];
  const moved = <T extends { itemId: string }>(row: T): T => ({
    ...row,
    itemId: newIdOf.get(row.itemId) ?? row.itemId,
  });
  const heads = await tx.select().from(boqRateBuildUp).where(inArray(boqRateBuildUp.itemId, ids));
  if (heads.length === 0) return;
  const parts = await tx
    .select()
    .from(boqRateComponent)
    .where(inArray(boqRateComponent.itemId, ids));
  try {
    for (let at = 0; at < heads.length; at += CHUNK) {
      await tx.insert(boqRateBuildUp).values(heads.slice(at, at + CHUNK).map(moved));
    }
    const copies = parts.map((part) => ({ ...moved(part), id: randomUUID() }));
    for (let at = 0; at < copies.length; at += CHUNK) {
      await tx.insert(boqRateComponent).values(copies.slice(at, at + CHUNK));
    }
  } catch (error) {
    throw redactedPriceError(error);
  }
}
