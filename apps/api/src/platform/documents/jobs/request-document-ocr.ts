import { randomUUID } from 'node:crypto';
import { documentOcrRequestedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Outbox } from '../../events/outbox.js';
import type { DocumentTextRequest } from './request-document-text.js';
import { grtOcrJobs } from './ocr-job.schema.js';

/**
 * Asks for scanned pages of a file to be read, in the caller's transaction, which is scoped to the
 * company whose file it is. Asking again for the same batch changes nothing.
 */
export async function requestDocumentOcr(
  tx: TenantTransaction,
  outbox: Outbox,
  request: DocumentTextRequest,
  pages: readonly number[],
): Promise<void> {
  const { projectId, orgId, attachmentId } = request;
  const [firstPage] = pages;
  if (firstPage === undefined) return;
  const jobId = randomUUID();
  const inserted = await tx
    .insert(grtOcrJobs)
    .values({
      id: jobId,
      tenantId: sql`${currentTenantId}`,
      projectId,
      recordType: request.recordType,
      recordId: request.recordId,
      attachmentId,
      requestedOrgId: orgId,
      sourceSha256: request.sourceSha256,
      pages: [...pages],
      firstPage,
    })
    .onConflictDoNothing({ target: [grtOcrJobs.attachmentId, grtOcrJobs.firstPage] })
    .returning({ id: grtOcrJobs.id });
  if (inserted.length === 0) return;
  await outbox.emit(tx, documentOcrRequestedV1, {
    aggregateId: jobId,
    aggregateVersion: 1,
    projectId,
    actor: { type: 'organisation', id: orgId },
    payload: { job_id: jobId, attachment_id: attachmentId, org_id: orgId },
  });
}
