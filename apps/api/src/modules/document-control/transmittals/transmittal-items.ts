/**
 * The files a person may put on a transmittal: one of a submittal revision, or the sheet of a
 * drawing revision. A drawing's CAD file is not offered: not every company may download it.
 */
import { MAX_TRANSMITTAL_FILE_CHOICES, type TransmittalChoices } from '@pm/contracts';
import { and, desc, eq, ilike, inArray, isNull, notInArray, or, type SQL } from 'drizzle-orm';
import {
  drawingRevisions,
  drawings,
  grtAttachments,
  locationNodes,
  submittalFiles,
  submittalRevisions,
  submittals,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DRAWING_REVISION_RECORD_TYPE } from '../register/drawings.schema.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from '../submittals/submittal.schema.js';
import type { TransmittalScope } from './transmittal.access.js';
import type { TransmittalItem } from './transmittal.issuer.js';

export interface SendableFile {
  readonly item: TransmittalItem;
  readonly scope: TransmittalScope;
}

/** Those of the named files the caller's company reads; row security hides the others. */
export async function sendableFiles(
  tx: TenantTransaction,
  attachmentIds: readonly string[],
): Promise<SendableFile[]> {
  const named = inArray(grtAttachments.id, [...attachmentIds]);
  const ofSubmittals = await submittalSheets(tx, named, attachmentIds.length);
  const ofDrawings = await drawingFiles(tx, named, attachmentIds.length);
  const found = [
    ...ofSubmittals.map((row) => ({
      ...row,
      recordType: SUBMITTAL_REVISION_RECORD_TYPE,
      revisionRef: String(row.revisionNo),
    })),
    ...ofDrawings.map((row) => ({ ...row, recordType: DRAWING_REVISION_RECORD_TYPE })),
  ];
  // A file without a hash was never accepted.
  return found.flatMap((row) =>
    row.sha256 === null
      ? []
      : [
          {
            item: {
              documentVersionId: row.documentVersionId,
              recordId: row.recordId,
              recordType: row.recordType,
              revisionRef: row.revisionRef,
              fileSha256: row.sha256,
            },
            scope: { disciplineCode: row.disciplineCode, locationPath: row.locationPath },
          },
        ],
  );
}

const fileColumns = {
  documentVersionId: grtAttachments.id,
  sha256: grtAttachments.sha256,
  fileName: grtAttachments.originalFilename,
};

/** The file rows of submittal revisions that match, newest first. */
function submittalSheets(tx: TenantTransaction, where: SQL | undefined, limit: number) {
  return tx
    .select({
      ...fileColumns,
      recordId: submittalRevisions.id,
      revisionNo: submittalRevisions.revisionNo,
      number: submittals.ref,
      titleEn: submittalRevisions.titleEn,
      titleAr: submittalRevisions.titleAr,
      disciplineCode: submittalRevisions.disciplineCode,
      locationPath: locationNodes.path,
    })
    .from(submittalFiles)
    .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
    .innerJoin(submittalRevisions, eq(submittalRevisions.id, submittalFiles.submittalRevisionId))
    .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
    .leftJoin(locationNodes, eq(locationNodes.id, submittalRevisions.locationNodeId))
    .where(and(eq(grtAttachments.status, 'clean'), where))
    .orderBy(desc(grtAttachments.createdAt))
    .limit(limit);
}

/** The sheets of drawing revisions that match, newest first. */
export function drawingFiles(tx: TenantTransaction, where: SQL | undefined, limit: number) {
  return tx
    .select({
      ...fileColumns,
      recordId: drawingRevisions.id,
      revisionRef: drawingRevisions.code,
      number: drawings.ref,
      titleEn: drawings.titleEn,
      titleAr: drawings.titleAr,
      disciplineCode: drawings.disciplineCode,
      locationPath: locationNodes.path,
    })
    .from(drawingRevisions)
    .innerJoin(grtAttachments, eq(grtAttachments.id, drawingRevisions.attachmentId))
    .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
    .leftJoin(locationNodes, eq(locationNodes.id, drawings.locationNodeId))
    .where(and(eq(grtAttachments.status, 'clean'), where))
    .orderBy(desc(grtAttachments.createdAt))
    .limit(limit);
}

/** A file that may be offered to a person who is choosing. */
export interface FileChoice {
  readonly choice: TransmittalChoices['files'][number];
  readonly scope: TransmittalScope;
}

const like = (text: string) => `%${text.replaceAll(/[\\%_]/g, '\\$&')}%`;

/** The newest files of the project that have left preparation and that the company reads. */
export async function fileChoices(
  tx: TenantTransaction,
  projectId: string,
  q: string | undefined,
): Promise<FileChoice[]> {
  const words = q === undefined ? undefined : like(q);
  const ofSubmittals = await submittalSheets(
    tx,
    and(
      eq(submittalRevisions.projectId, projectId),
      notInArray(submittalRevisions.state, ['draft', 'discarded']),
      isNull(submittals.deletedAt),
      words === undefined
        ? undefined
        : or(
            ilike(submittals.ref, words),
            ilike(submittalRevisions.titleEn, words),
            ilike(submittalRevisions.titleAr, words),
          ),
    ),
    MAX_TRANSMITTAL_FILE_CHOICES,
  );
  const ofDrawings = await drawingFiles(
    tx,
    and(
      eq(drawings.projectId, projectId),
      inArray(drawingRevisions.container, ['shared', 'published']),
      words === undefined
        ? undefined
        : or(
            ilike(drawings.ref, words),
            ilike(drawings.titleEn, words),
            ilike(drawings.titleAr, words),
          ),
    ),
    MAX_TRANSMITTAL_FILE_CHOICES,
  );
  const rows = [
    ...ofSubmittals.map(({ revisionNo, ...row }) => ({
      ...row,
      kind: 'submittal' as const,
      revision: String(revisionNo),
    })),
    ...ofDrawings.map(({ revisionRef, ...row }) => ({
      ...row,
      kind: 'drawing' as const,
      revision: revisionRef,
    })),
  ];
  return rows.map(({ documentVersionId, kind, number, titleEn, titleAr, revision, ...row }) => ({
    choice: {
      attachmentId: documentVersionId,
      kind,
      number,
      titleEn,
      titleAr,
      revision,
      fileName: row.fileName,
    },
    scope: { disciplineCode: row.disciplineCode, locationPath: row.locationPath },
  }));
}
