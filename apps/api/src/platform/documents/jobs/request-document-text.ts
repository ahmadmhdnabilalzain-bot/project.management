import { randomUUID } from 'node:crypto';
import { documentTextRequestedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Outbox } from '../../events/outbox.js';
import { grtTextJobs } from './text-job.schema.js';

/** A clean file on a grant-protected record, and the company that added it. */
export interface DocumentTextRequest {
  readonly projectId: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly attachmentId: string;
  readonly orgId: string;
  readonly sourceSha256: string;
}

/**
 * Asks for the text of a file, in the caller's transaction, which is scoped to the company whose
 * file it is. Asking again for the same file changes nothing.
 */
export async function requestDocumentText(
  tx: TenantTransaction,
  outbox: Outbox,
  request: DocumentTextRequest,
): Promise<void> {
  const { projectId, orgId, attachmentId } = request;
  const jobId = randomUUID();
  const inserted = await tx
    .insert(grtTextJobs)
    .values({
      id: jobId,
      tenantId: sql`${currentTenantId}`,
      projectId,
      recordType: request.recordType,
      recordId: request.recordId,
      attachmentId,
      requestedOrgId: orgId,
      sourceSha256: request.sourceSha256,
    })
    .onConflictDoNothing({ target: grtTextJobs.attachmentId })
    .returning({ id: grtTextJobs.id });
  if (inserted.length === 0) return;
  await outbox.emit(tx, documentTextRequestedV1, {
    aggregateId: jobId,
    aggregateVersion: 1,
    projectId,
    actor: { type: 'organisation', id: orgId },
    payload: { job_id: jobId, attachment_id: attachmentId, org_id: orgId },
  });
}
