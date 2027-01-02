import { inArray } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ISSUED_FOR_TENDER } from './drawing-rules.js';
import { drawingRevisions } from './drawings.schema.js';

export interface TenderDocument {
  readonly id: string;
  /** Published and marked `IFT`: the only kind a tender package may hold. */
  readonly issuedForTender: boolean;
  readonly fileSha256: string | null;
}

/**
 * The register's answer to a tender package. Only revisions the caller may see come back: the
 * grants of the register decide, not the tender.
 */
export async function findTenderDocuments(
  tx: TenantTransaction,
  revisionIds: readonly string[],
): Promise<readonly TenderDocument[]> {
  if (revisionIds.length === 0) return [];
  const rows = await tx
    .select({
      id: drawingRevisions.id,
      container: drawingRevisions.container,
      statusCode: drawingRevisions.statusCode,
      fileSha256: drawingRevisions.fileSha256,
    })
    .from(drawingRevisions)
    .where(inArray(drawingRevisions.id, [...revisionIds]));
  return rows.map(({ id, container, statusCode, fileSha256 }) => ({
    id,
    issuedForTender: container === 'published' && statusCode === ISSUED_FOR_TENDER,
    fileSha256,
  }));
}
