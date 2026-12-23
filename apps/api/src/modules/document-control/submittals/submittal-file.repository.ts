import type { SubmittalFile, SubmittalFileRole } from '@pm/contracts';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { UncheckedObject } from '../../attachments/retired-objects.js';
import { copyStateOf } from '../../../platform/documents/jobs/canonical-copy-readiness.js';
import { grtConversionJobs } from '../../../platform/documents/jobs/conversion-job.schema.js';
import { grtDocumentJobs } from '../../../platform/documents/jobs/document-job.schema.js';
import { grtAttachments, submittalFiles } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { isReviewedAsPdf } from './domain/review-files.js';
import type { SubmittalFileRecord } from './submittal.model.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';

/** A stored file in one of these states was never proven clean. */
const UNCHECKED: ReadonlySet<string> = new Set(['quarantined', 'scan_failed', 'infected']);

/** Reads and writes of what each file of a revision is. Every call runs inside `withScope`. */
export class SubmittalFileRepository {
  /** The role of this file on the revision, replacing an earlier one. */
  async setFile(
    tx: TenantTransaction,
    file: {
      readonly tenantId: string;
      readonly projectId: string;
      readonly revisionId: string;
      readonly userId: string;
    } & Pick<SubmittalFile, 'attachmentId' | 'role'>,
  ): Promise<void> {
    await tx
      .insert(submittalFiles)
      .values({
        tenantId: file.tenantId,
        projectId: file.projectId,
        submittalRevisionId: file.revisionId,
        attachmentId: file.attachmentId,
        role: file.role,
        createdBy: file.userId,
      })
      .onConflictDoUpdate({
        target: [submittalFiles.tenantId, submittalFiles.attachmentId],
        set: { role: file.role },
      });
  }

  async removeFile(tx: TenantTransaction, revisionId: string, attachmentId: string) {
    const removed = await tx
      .delete(submittalFiles)
      .where(
        and(
          eq(submittalFiles.submittalRevisionId, revisionId),
          eq(submittalFiles.attachmentId, attachmentId),
        ),
      )
      .returning({ id: submittalFiles.id });
    return removed.length > 0;
  }

  /**
   * Closes the upload from any state, and the copies made of it: a copy left behind could still be
   * fetched by its id. The new row version makes a confirmation or a scan that is still running
   * miss the row, so neither brings the file back. Returns the object to delete if the upload
   * never passed its scan.
   */
  async retireUpload(tx: TenantTransaction, attachmentId: string): Promise<UncheckedObject[]> {
    // Locked first: a copy job that is recording holds the source, so its copy is found below.
    const [source] = await tx
      .select({ status: grtAttachments.status, storageKey: grtAttachments.storageKey })
      .from(grtAttachments)
      .where(eq(grtAttachments.id, attachmentId))
      .for('update');
    const copies = [
      ...(await tx
        .select({ id: grtDocumentJobs.resultAttachmentId })
        .from(grtDocumentJobs)
        .where(eq(grtDocumentJobs.attachmentId, attachmentId))),
      // And the PDF made of a drawing file.
      ...(await tx
        .select({ id: grtConversionJobs.resultAttachmentId })
        .from(grtConversionJobs)
        .where(eq(grtConversionJobs.attachmentId, attachmentId))),
    ];
    const ids = [attachmentId, ...copies.flatMap(({ id }) => (id === null ? [] : [id]))];
    await tx
      .update(grtAttachments)
      .set({
        status: 'deleted',
        completionLeaseUntil: null,
        updatedAt: sql`now()`,
        rowVersion: sql`${grtAttachments.rowVersion} + 1`,
      })
      .where(and(inArray(grtAttachments.id, ids), ne(grtAttachments.status, 'deleted')));
    return source !== undefined && UNCHECKED.has(source.status)
      ? [{ attachmentId, storageKey: source.storageKey }]
      : [];
  }

  /** True when this is an upload of the revision, by its own company, that was not deleted. */
  async isFileOf(
    tx: TenantTransaction,
    revision: { readonly id: string; readonly ownerOrgId: string },
    attachmentId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: grtAttachments.id })
      .from(grtAttachments)
      .where(
        and(
          eq(grtAttachments.id, attachmentId),
          eq(grtAttachments.recordType, SUBMITTAL_REVISION_RECORD_TYPE),
          eq(grtAttachments.recordId, revision.id),
          eq(grtAttachments.uploadedOrgId, revision.ownerOrgId),
          eq(grtAttachments.origin, 'uploaded'),
          ne(grtAttachments.status, 'deleted'),
        ),
      );
    return rows.length > 0;
  }

  /** The named files of each revision, deleted uploads left out. */
  async filesOf(tx: TenantTransaction, revisionIds: readonly string[]) {
    if (revisionIds.length === 0) return new Map<string, SubmittalFileRecord[]>();
    // A copy job is read by whoever holds the record, as the file itself is.
    const rows = await tx
      .select({
        revisionId: submittalFiles.submittalRevisionId,
        attachmentId: submittalFiles.attachmentId,
        role: submittalFiles.role,
        uploadedOrgId: grtAttachments.uploadedOrgId,
        origin: grtAttachments.origin,
        contentType: grtAttachments.declaredContentType,
        status: grtAttachments.status,
        job: grtDocumentJobs,
        conversion: grtConversionJobs,
      })
      .from(submittalFiles)
      .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
      .leftJoin(grtDocumentJobs, eq(grtDocumentJobs.attachmentId, submittalFiles.attachmentId))
      .leftJoin(grtConversionJobs, eq(grtConversionJobs.attachmentId, submittalFiles.attachmentId))
      .where(
        and(
          inArray(submittalFiles.submittalRevisionId, [...revisionIds]),
          ne(grtAttachments.status, 'deleted'),
        ),
      )
      .orderBy(submittalFiles.createdAt, submittalFiles.id);
    return new Map(
      [...Map.groupBy(rows, (row) => row.revisionId)].map(([id, own]) => [
        id,
        own.map((row): SubmittalFileRecord => {
          const { conversion } = row;
          const reviewed = isReviewedAsPdf(row);
          const copy = reviewed
            ? copyStateOf(row)
            : { state: 'not_needed' as const, failureCode: null };
          return {
            ...(reviewed && conversion !== null ? { drawing: drawingOf(conversion) } : {}),
            attachmentId: row.attachmentId,
            role: row.role as SubmittalFileRole,
            uploadedOrgId: row.uploadedOrgId,
            copyState: copy.state,
            // A drawing file says why in its own words.
            copyFailureCode: conversion === null ? copy.failureCode : null,
          };
        }),
      ]),
    );
  }
}

function drawingOf(job: typeof grtConversionJobs.$inferSelect) {
  const status =
    job.status === 'succeeded' ? 'ready' : job.status === 'failed' ? 'failed' : 'preparing';
  return {
    status,
    failureCode: status === 'failed' ? job.failureCode : null,
    problems: job.report?.problems ?? [],
    fitted: job.report?.pages.some((page) => page.scale === 'fitted') ?? false,
    confirmedAt: job.confirmedAt?.toISOString() ?? null,
    pdfAttachmentId: job.resultAttachmentId,
  } as const;
}
