/**
 * The page sizes of a drawing revision, in points as displayed (design `drawing-pins.md`). A job
 * measures the file once it is shared; until it has, the port knows none.
 */
import { and, eq, getTableColumns } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { drawingRevisions } from '../register/drawings.schema.js';
import { drawingRevisionSheets as sheets } from './pins.schema.js';

export interface SheetSize {
  readonly width: number;
  readonly height: number;
}

export const SHEET_SIZES = Symbol('SHEET_SIZES');

export interface SheetSizes {
  /** By page number, from 1. Empty when the revision's file was never measured. */
  of(tx: TenantTransaction, revisionId: string): Promise<ReadonlyMap<number, SheetSize>>;
}

/** What the measuring job stored for the file the revision holds now. */
export const recordedSheets: SheetSizes = {
  async of(tx, revisionId) {
    const rows = await tx
      .select(getTableColumns(sheets))
      .from(sheets)
      .innerJoin(
        drawingRevisions,
        and(
          eq(drawingRevisions.id, sheets.revisionId),
          eq(drawingRevisions.fileSha256, sheets.fileSha256),
        ),
      )
      .where(eq(sheets.revisionId, revisionId));
    return new Map(rows.map(({ pageNo, width, height }) => [pageNo, { width, height }]));
  },
};

export async function recordSheets(
  tx: TenantTransaction,
  rows: readonly (typeof sheets.$inferInsert)[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .insert(sheets)
    .values([...rows])
    .onConflictDoNothing();
}

/** R-33: the same sheet when width and height agree within 0.5 %. */
export function sameSheet(a: SheetSize | undefined, b: SheetSize | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  const agrees = (x: number, y: number) => Math.abs(x - y) <= Math.max(x, y) * 0.005;
  return agrees(a.width, b.width) && agrees(a.height, b.height);
}
