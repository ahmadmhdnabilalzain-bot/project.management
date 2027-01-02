/**
 * The stamped files of a decision (design 02 §2.4.4a): the review stamp drawn on a copy of the
 * canonical copy of each reviewed drawing. The upload and the canonical copy are never changed.
 */
import { reviewStampV1, type ReviewStampData } from '@pm/doc-templates';
import { and, asc, eq, ne } from 'drizzle-orm';
import { grtAttachments, submittalFiles } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { canonicalCopyReadiness } from '../../../platform/documents/jobs/canonical-copy-readiness.js';
import {
  type DocumentRenderRequest,
  requestDocumentRender,
} from '../../../platform/documents/jobs/request-document-render.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { isReviewedAsPdf } from './domain/review-files.js';
import { reviewedDrawings } from './domain/stamped-files.js';
import type { OrganisationStamps } from './organisation-stamps.js';

/** What every stamp of one decision shares, and whose act asks for them. */
export interface StampRequest extends Pick<
  DocumentRenderRequest,
  'projectId' | 'recordType' | 'recordId' | 'causeId' | 'causeStepId' | 'orgId' | 'userId'
> {
  readonly locale: DocumentRenderRequest['locale'];
  readonly theme: DocumentRenderRequest['theme'];
  /** The company whose seal is drawn, which need not be the one that asks for the file. */
  readonly sealOrgId: string;
  readonly stamp: Omit<ReviewStampData, 'sourceSha256' | 'page' | 'seal'>;
}

/**
 * The drawing of the revision, or the data sheet of a material submittal, which has no drawing.
 * Only a PDF with a canonical copy can be stamped: nothing may be drawn on what was not reviewed.
 */
async function filesToStamp(tx: TenantTransaction, revisionId: string) {
  const files = await tx
    .select({
      attachmentId: grtAttachments.id,
      role: submittalFiles.role,
      contentType: grtAttachments.declaredContentType,
    })
    .from(submittalFiles)
    .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
    .where(
      and(eq(submittalFiles.submittalRevisionId, revisionId), ne(grtAttachments.status, 'deleted')),
    )
    .orderBy(asc(submittalFiles.createdAt), asc(submittalFiles.id));
  const drawings = reviewedDrawings(files.filter(isReviewedAsPdf));
  const readiness = await canonicalCopyReadiness(
    tx,
    drawings.map((file) => file.attachmentId),
  );
  return readiness.answer === 'made'
    ? readiness.copies.map((copy) => ({ id: copy.copyAttachmentId, sha256: copy.sha256 }))
    : [];
}

export async function requestStampedFiles(
  tx: TenantTransaction,
  dependencies: { readonly outbox: Outbox; readonly stamps: OrganisationStamps },
  { stamp, recordId, sealOrgId, ...request }: StampRequest,
): Promise<void> {
  const copies = await filesToStamp(tx, recordId);
  if (copies.length === 0) return;
  const seal = await dependencies.stamps.sealOf(tx, sealOrgId);
  for (const copy of copies) {
    await requestDocumentRender(tx, dependencies.outbox, {
      ...request,
      recordId,
      template: reviewStampV1,
      sourceAttachmentId: copy.id,
      data: { ...stamp, sourceSha256: copy.sha256 },
      ...(seal === undefined ? {} : { images: { seal } }),
    });
  }
}
