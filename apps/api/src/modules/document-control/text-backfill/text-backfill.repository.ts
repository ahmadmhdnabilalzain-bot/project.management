import { and, asc, eq, exists, inArray, isNotNull, isNull, notExists, or } from 'drizzle-orm';
import { grtAttachments, participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { grtDocumentJobs } from '../../../platform/documents/jobs/document-job.schema.js';
import type { DocumentTextRequest } from '../../../platform/documents/jobs/request-document-text.js';
import { grtTextJobs } from '../../../platform/documents/jobs/text-job.schema.js';
import { OFFICE_CONTENT_TYPES } from '../../../platform/documents/text/index.js';

/** A company that takes part in a project and may write on it. */
export interface Runner {
  readonly projectId: string;
  readonly organisationId: string;
}

/** Every active participation with a login, in a stable order. Read by tenant alone. */
export async function runners(tx: TenantTransaction): Promise<readonly Runner[]> {
  return tx
    .selectDistinct({
      projectId: participants.projectId,
      organisationId: participants.organisationId,
    })
    .from(participants)
    .where(
      and(
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(asc(participants.projectId), asc(participants.organisationId));
}

/**
 * Clean files the company added whose text nobody has asked for, oldest first: an Office file as
 * it was uploaded, and the canonical copy made of a PDF. Inside the company's `withScope`.
 */
export async function filesWithoutText(
  tx: TenantTransaction,
  { projectId, organisationId }: Runner,
  recordTypes: readonly string[],
  limit: number,
): Promise<readonly DocumentTextRequest[]> {
  const file = grtAttachments;
  const rows = await tx
    .select({
      recordType: file.recordType,
      recordId: file.recordId,
      attachmentId: file.id,
      sourceSha256: file.sha256,
    })
    .from(file)
    .where(
      and(
        eq(file.projectId, projectId),
        eq(file.uploadedOrgId, organisationId),
        eq(file.status, 'clean'),
        isNotNull(file.sha256),
        inArray(file.recordType, [...recordTypes]),
        or(
          inArray(file.declaredContentType, [...OFFICE_CONTENT_TYPES]),
          exists(
            tx
              .select({ id: grtDocumentJobs.id })
              .from(grtDocumentJobs)
              .where(eq(grtDocumentJobs.resultAttachmentId, file.id)),
          ),
        ),
        notExists(
          tx
            .select({ id: grtTextJobs.id })
            .from(grtTextJobs)
            .where(eq(grtTextJobs.attachmentId, file.id)),
        ),
      ),
    )
    .orderBy(asc(file.createdAt), asc(file.id))
    .limit(limit);
  // `isNotNull` above: the column allows none only before the scan.
  return rows.flatMap(({ sourceSha256, ...row }) =>
    sourceSha256 === null ? [] : [{ ...row, projectId, orgId: organisationId, sourceSha256 }],
  );
}
