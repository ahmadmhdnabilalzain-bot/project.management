import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { drawingPinPlacements, drawingPins } from './pins.schema.js';

export type PinRow = typeof drawingPins.$inferSelect;
export type PlacementRow = typeof drawingPinPlacements.$inferSelect;
export interface PlacedPin {
  readonly pin: PinRow;
  readonly placement: PlacementRow;
}

/**
 * The only reader and writer of the pin tables. A placement shows only to a company that holds a
 * grant on its revision; which record a caller may be told of is the service's to judge.
 */
const placed = (tx: TenantTransaction) =>
  tx
    .select({ pin: drawingPins, placement: drawingPinPlacements })
    .from(drawingPinPlacements)
    .innerJoin(drawingPins, eq(drawingPins.id, drawingPinPlacements.pinId));

export function onRevision(tx: TenantTransaction, revisionId: string): Promise<PlacedPin[]> {
  return placed(tx)
    .where(and(eq(drawingPinPlacements.revisionId, revisionId), isNull(drawingPins.removedAt)))
    .orderBy(asc(drawingPins.id));
}

export function ofSubject(
  tx: TenantTransaction,
  projectId: string,
  subjectType: string,
  subjectId: string,
): Promise<PlacedPin[]> {
  return placed(tx)
    .where(
      and(
        eq(drawingPins.projectId, projectId),
        eq(drawingPins.subjectType, subjectType),
        eq(drawingPins.subjectId, subjectId),
        isNull(drawingPins.removedAt),
      ),
    )
    .orderBy(asc(drawingPins.id), asc(drawingPinPlacements.placedAt));
}

/** The newest placement of every live pin of a drawing, as far as the caller holds its revision. */
export function latestOfDrawing(tx: TenantTransaction, drawingId: string): Promise<PlacedPin[]> {
  return tx
    .selectDistinctOn([drawingPins.id], { pin: drawingPins, placement: drawingPinPlacements })
    .from(drawingPinPlacements)
    .innerJoin(drawingPins, eq(drawingPins.id, drawingPinPlacements.pinId))
    .where(and(eq(drawingPins.drawingId, drawingId), isNull(drawingPins.removedAt)))
    .orderBy(drawingPins.id, desc(drawingPinPlacements.placedAt));
}

/** Each live pin's placements on a drawing, newest first, as far as the caller holds them. */
export function allOfDrawing(tx: TenantTransaction, drawingId: string): Promise<PlacedPin[]> {
  return placed(tx)
    .where(and(eq(drawingPins.drawingId, drawingId), isNull(drawingPins.removedAt)))
    .orderBy(asc(drawingPins.id), desc(drawingPinPlacements.placedAt));
}

/** A place that waits for a person is taken as carried. One a person has answered stays. */
export async function markCarried(
  tx: TenantTransaction,
  { pinId, revisionId }: PlacementRow,
): Promise<void> {
  await tx
    .update(drawingPinPlacements)
    .set({ status: 'carried' })
    .where(
      and(
        eq(drawingPinPlacements.pinId, pinId),
        eq(drawingPinPlacements.revisionId, revisionId),
        eq(drawingPinPlacements.status, 'needs_review'),
      ),
    );
}

export async function lockPin(
  tx: TenantTransaction,
  drawingId: string,
  pinId: string,
): Promise<PinRow | undefined> {
  const [row] = await tx
    .select()
    .from(drawingPins)
    .where(
      and(
        eq(drawingPins.id, pinId),
        eq(drawingPins.drawingId, drawingId),
        isNull(drawingPins.removedAt),
      ),
    )
    .for('update');
  return row;
}

export async function placementsOf(tx: TenantTransaction, pinId: string): Promise<PlacementRow[]> {
  return tx
    .select()
    .from(drawingPinPlacements)
    .where(eq(drawingPinPlacements.pinId, pinId))
    .orderBy(desc(drawingPinPlacements.placedAt));
}

export async function insertPin(
  tx: TenantTransaction,
  pin: typeof drawingPins.$inferInsert,
): Promise<PinRow> {
  const [row] = await tx.insert(drawingPins).values(pin).returning();
  if (row === undefined) throw new Error('The pin insert returned no row.');
  return row;
}

/** One placement for each pin and revision: written again, it is replaced. */
export async function place(
  tx: TenantTransaction,
  placement: typeof drawingPinPlacements.$inferInsert,
): Promise<PlacementRow> {
  const { pageNo, x, y, status, placedBy } = placement;
  const [row] = await tx
    .insert(drawingPinPlacements)
    .values(placement)
    .onConflictDoUpdate({
      target: [
        drawingPinPlacements.tenantId,
        drawingPinPlacements.pinId,
        drawingPinPlacements.revisionId,
      ],
      set: { pageNo, x, y, status, placedBy },
    })
    .returning();
  if (row === undefined) throw new Error('The placement write returned no row.');
  return row;
}

export async function addCarried(
  tx: TenantTransaction,
  placements: readonly (typeof drawingPinPlacements.$inferInsert)[],
): Promise<void> {
  if (placements.length === 0) return;
  await tx
    .insert(drawingPinPlacements)
    .values([...placements])
    .onConflictDoNothing();
}

export async function touchPin(
  tx: TenantTransaction,
  pin: PinRow,
  change: { removedAt?: Date; removedBy?: string } = {},
): Promise<PinRow> {
  const [row] = await tx
    .update(drawingPins)
    .set({ ...change, rowVersion: pin.rowVersion + 1 })
    .where(inArray(drawingPins.id, [pin.id]))
    .returning();
  if (row === undefined) throw new Error(`Pin ${pin.id} was not updated.`);
  return row;
}
