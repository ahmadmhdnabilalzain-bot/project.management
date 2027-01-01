import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { findTenderDocuments, type TenderDocument } from '../../document-control/index.js';
import { documentInvalid, documentNotIssuedForTender } from '../tendering.errors.js';

/**
 * The revisions as the register holds them now, each visible to the caller and issued for tender.
 * Asked when a drawing is picked and again at issue: it may have been superseded since.
 */
export async function requireIssuedForTender(
  tx: TenantTransaction,
  revisionIds: readonly string[],
): Promise<readonly TenderDocument[]> {
  const documents = await findTenderDocuments(tx, revisionIds);
  if (documents.length !== revisionIds.length) throw documentInvalid();
  if (documents.some((document) => !document.issuedForTender)) throw documentNotIssuedForTender();
  return documents;
}
