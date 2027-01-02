/** The stamps a print copy draws: those placed on the very bytes it is made from. */
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SheetStamp } from '../../../platform/documents/overlay/draw-stamps.js';
import { stampsToPrint } from './drawing-stamps.repository.js';

export async function sheetStamps(
  tx: TenantTransaction,
  revisionId: string,
  sourceSha256: string,
): Promise<SheetStamp[]> {
  const rows = await stampsToPrint(tx, revisionId, sourceSha256);
  return rows.map((row) => ({
    page: row.pageNo,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    image: row.image,
    imageKey: row.imageSha256,
    lines: [row.textEn, row.textAr, dubaiDateOf(row.appliedAt)],
  }));
}
