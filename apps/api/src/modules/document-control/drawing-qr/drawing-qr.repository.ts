import { eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { drawingScanTokens } from './drawing-qr.schema.js';

export interface ScanTarget {
  readonly projectId: string;
  readonly revisionId: string;
}

export async function insertScanToken(
  tx: TenantTransaction,
  row: typeof drawingScanTokens.$inferInsert,
): Promise<void> {
  await tx.insert(drawingScanTokens).values(row);
}

/** Row security keeps the search to the caller's tenant. */
export async function findScanTarget(
  tx: TenantTransaction,
  tokenHash: string,
): Promise<ScanTarget | undefined> {
  const [row] = await tx
    .select({
      projectId: drawingScanTokens.projectId,
      revisionId: drawingScanTokens.revisionId,
    })
    .from(drawingScanTokens)
    .where(eq(drawingScanTokens.tokenHash, tokenHash));
  return row;
}
