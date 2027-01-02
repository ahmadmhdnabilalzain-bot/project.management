import type { SubmittalFile, SubmittalFileRole } from '@pm/contracts';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { retireUpload } from '../../attachments/retire-upload.js';
import type { UncheckedObject } from '../../attachments/retired-objects.js';
import { copyStateOf } from '../../../platform/documents/jobs/canonical-copy-readiness.js';
import { grtDocumentJobs } from '../../../platform/documents/jobs/document-job.schema.js';
import { grtAttachments, submittalFiles } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { isOnRevision } from './domain/draft-files.js';
import type { SubmittalFileRecord } from './submittal.model.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';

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
    // Two statements, not an upsert: the database asks who uploaded a file when it is named, and
    // an upsert would ask again for a file of a company that left. The draft is locked.
    const renamed = await tx
      .update(submittalFiles)
      .set({ role: file.role })
      .where(
        and(
          eq(submittalFiles.submittalRevisionId, file.revisionId),
          eq(submittalFiles.attachmentId, file.attachmentId),
        ),
      )
      .returning({ id: submittalFiles.id });
    if (renamed.length > 0) return;
    await tx.insert(submittalFiles).values({
      tenantId: file.tenantId,
      projectId: file.projectId,
      submittalRevisionId: file.revisionId,
      attachmentId: file.attachmentId,
      role: file.role,
      createdBy: file.userId,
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

  /** Retires the upload and its copies (`retire-upload.ts`). */
  retireUpload(tx: TenantTransaction, attachmentId: string): Promise<UncheckedObject[]> {
    return retireUpload(tx, attachmentId);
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
      })
      .from(submittalFiles)
      .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
      .leftJoin(grtDocumentJobs, eq(grtDocumentJobs.attachmentId, submittalFiles.attachmentId))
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
          const copy = copyStateOf(row);
          return {
            attachmentId: row.attachmentId,
            role: row.role as SubmittalFileRole,
            uploadedOrgId: row.uploadedOrgId,
            copyState: copy.state,
            copyFailureCode: copy.failureCode,
          };
        }),
      ]),
    );
  }
}

export interface RevisionUpload {
  readonly id: string;
  readonly status: string;
  readonly uploadedOrgId: string;
  /** False for a file that is set aside (`domain/draft-files.ts`). */
  readonly onRevision: boolean;
}

/** Every upload of the revision that was not deleted, as row security shows them to `tx`. */
export async function revisionUploads(
  tx: TenantTransaction,
  revision: { readonly id: string; readonly ownerOrgId: string },
): Promise<RevisionUpload[]> {
  const rows = await tx
    .select({
      id: grtAttachments.id,
      status: grtAttachments.status,
      uploadedOrgId: grtAttachments.uploadedOrgId,
      namedAs: submittalFiles.id,
    })
    .from(grtAttachments)
    .leftJoin(
      submittalFiles,
      and(
        eq(submittalFiles.attachmentId, grtAttachments.id),
        eq(submittalFiles.submittalRevisionId, revision.id),
      ),
    )
    .where(
      and(
        eq(grtAttachments.recordType, SUBMITTAL_REVISION_RECORD_TYPE),
        eq(grtAttachments.recordId, revision.id),
        // The canonical copy the system made of an upload is not a second file of the revision.
        eq(grtAttachments.origin, 'uploaded'),
        ne(grtAttachments.status, 'deleted'),
      ),
    );
  return rows.map(({ namedAs, ...upload }) => ({
    ...upload,
    onRevision: isOnRevision({ ...upload, named: namedAs !== null }, revision.ownerOrgId),
  }));
}

/** The set-aside uploads of the revision and the copies made of them. */
export async function setAsideFiles(
  tx: TenantTransaction,
  revision: { readonly id: string; readonly ownerOrgId: string },
): Promise<string[]> {
  const setAside = (await revisionUploads(tx, revision))
    .filter((upload) => !upload.onRevision)
    .map((upload) => upload.id);
  if (setAside.length === 0) return [];
  const copies = await tx
    .select({ id: grtDocumentJobs.resultAttachmentId })
    .from(grtDocumentJobs)
    .where(inArray(grtDocumentJobs.attachmentId, setAside));
  return [...setAside, ...copies.flatMap(({ id }) => (id === null ? [] : [id]))];
}
