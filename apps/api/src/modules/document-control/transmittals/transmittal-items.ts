/**
 * The files a person may put on a transmittal: one of a submittal revision, or the sheet of a
 * drawing revision. A drawing's CAD file is not offered: not every company may download it.
 */
import { and, eq, inArray } from 'drizzle-orm';
import {
  drawingRevisions,
  drawings,
  grtAttachments,
  locationNodes,
  submittalFiles,
  submittalRevisions,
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
  const found = [
    ...(await submittalSheets(tx, attachmentIds)),
    ...(await drawingSheets(tx, attachmentIds)),
  ];
  // A file without a hash was never accepted.
  return found.flatMap(({ sha256, disciplineCode, locationPath, ...item }) =>
    sha256 === null
      ? []
      : [{ item: { ...item, fileSha256: sha256 }, scope: { disciplineCode, locationPath } }],
  );
}

const fileColumns = { documentVersionId: grtAttachments.id, sha256: grtAttachments.sha256 };

async function submittalSheets(tx: TenantTransaction, attachmentIds: readonly string[]) {
  const rows = await tx
    .select({
      ...fileColumns,
      recordId: submittalRevisions.id,
      revisionNo: submittalRevisions.revisionNo,
      disciplineCode: submittalRevisions.disciplineCode,
      locationPath: locationNodes.path,
    })
    .from(submittalFiles)
    .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
    .innerJoin(submittalRevisions, eq(submittalRevisions.id, submittalFiles.submittalRevisionId))
    .leftJoin(locationNodes, eq(locationNodes.id, submittalRevisions.locationNodeId))
    .where(and(inArray(grtAttachments.id, [...attachmentIds]), eq(grtAttachments.status, 'clean')));
  return rows.map(({ revisionNo, ...row }) => ({
    ...row,
    recordType: SUBMITTAL_REVISION_RECORD_TYPE,
    revisionRef: String(revisionNo),
  }));
}

async function drawingSheets(tx: TenantTransaction, attachmentIds: readonly string[]) {
  const rows = await tx
    .select({
      ...fileColumns,
      recordId: drawingRevisions.id,
      revisionRef: drawingRevisions.code,
      disciplineCode: drawings.disciplineCode,
      locationPath: locationNodes.path,
    })
    .from(drawingRevisions)
    .innerJoin(grtAttachments, eq(grtAttachments.id, drawingRevisions.attachmentId))
    .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
    .leftJoin(locationNodes, eq(locationNodes.id, drawings.locationNodeId))
    .where(and(inArray(grtAttachments.id, [...attachmentIds]), eq(grtAttachments.status, 'clean')));
  return rows.map((row) => ({ ...row, recordType: DRAWING_REVISION_RECORD_TYPE }));
}
