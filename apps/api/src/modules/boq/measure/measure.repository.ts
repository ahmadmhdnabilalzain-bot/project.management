/** Scales and measurements. Row security shows and takes only those of the caller's company. */
import { and, asc, count, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { boqMeasurement, drawingScale } from '../persistence/measure-schema.js';

export type StoredScale = typeof drawingScale.$inferSelect;
export type StoredMeasurement = typeof boqMeasurement.$inferSelect;

export interface SheetKey {
  readonly revisionId: string;
  readonly fileSha256: string;
  readonly pageNo: number;
}

const onSheet = (
  table: typeof drawingScale | typeof boqMeasurement,
  { revisionId, fileSha256, pageNo }: SheetKey,
) =>
  and(eq(table.revisionId, revisionId), eq(table.fileSha256, fileSha256), eq(table.pageNo, pageNo));

/** Locked when asked, so that a scale and the results computed from it change together. */
export async function findScale(
  tx: TenantTransaction,
  sheet: SheetKey,
  { lock = false } = {},
): Promise<StoredScale | undefined> {
  const query = tx.select().from(drawingScale).where(onSheet(drawingScale, sheet));
  const [row] = await (lock ? query.for('update') : query);
  return row;
}

export function measurementsOnSheet(
  tx: TenantTransaction,
  sheet: SheetKey,
): Promise<StoredMeasurement[]> {
  return tx
    .select()
    .from(boqMeasurement)
    .where(onSheet(boqMeasurement, sheet))
    .orderBy(asc(boqMeasurement.createdAt), asc(boqMeasurement.id));
}

export async function countOnSheet(tx: TenantTransaction, sheet: SheetKey): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(boqMeasurement)
    .where(onSheet(boqMeasurement, sheet));
  return row?.total ?? 0;
}

export async function findMeasurement(
  tx: TenantTransaction,
  id: string,
): Promise<StoredMeasurement | undefined> {
  const [row] = await tx
    .select()
    .from(boqMeasurement)
    .where(eq(boqMeasurement.id, id))
    .for('update');
  return row;
}

export function measurementsOfBill(
  tx: TenantTransaction,
  billId: string,
  itemLineageId?: string,
): Promise<StoredMeasurement[]> {
  return tx
    .select()
    .from(boqMeasurement)
    .where(
      and(
        eq(boqMeasurement.billId, billId),
        itemLineageId === undefined ? undefined : eq(boqMeasurement.itemLineageId, itemLineageId),
      ),
    )
    .orderBy(asc(boqMeasurement.createdAt), asc(boqMeasurement.id));
}
