/**
 * The transmittal of records another module sends for record (`platform/record-issue`). Who may
 * receive what is decided here: a shared record is read by every company that signs in to the
 * project, a drawing only by a company that holds a grant on it.
 */
import { PROBLEM_CODES } from '@pm/contracts';
import { inArray } from 'drizzle-orm';
import { attachments, drawingRevisions } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type {
  RecordIssue,
  RecordIssueFile,
  RecordTransmittalSource,
  SentFile,
} from '../../../platform/record-issue/record-transmittals.js';
import { DRAWING_REVISION_RECORD_TYPE } from '../register/drawings.schema.js';
import { assertAddressable } from './addressees.js';
import { drawingFiles } from './transmittal-items.js';
import type { TransmittalIssuer, TransmittalItem } from './transmittal.issuer.js';
import { assertEntitled } from './transmittal.entitlement.js';

const notReady = () =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'A file of the records cannot be sent.');

type Found = Pick<SentFile, 'documentVersionId' | 'fileSha256'>;

/** Each file with the version and hash it goes out as; a file without either refuses the issue. */
async function resolve(
  tx: TenantTransaction,
  files: readonly RecordIssueFile[],
): Promise<SentFile[]> {
  const shared = files.flatMap((f) => (f.source === 'shared' ? [f.attachmentId] : []));
  const drawn = files.flatMap((f) => (f.source === 'drawing' ? [f.drawingRevisionId] : []));
  const stored = await tx
    .select({
      id: attachments.id,
      recordType: attachments.recordType,
      recordId: attachments.recordId,
      status: attachments.status,
      sha256: attachments.sha256,
    })
    .from(attachments)
    .where(inArray(attachments.id, shared));
  const ofDrawings = await drawingFiles(tx, inArray(drawingRevisions.id, drawn), drawn.length);
  const find = (file: RecordIssueFile): Found | undefined => {
    if (file.source === 'drawing') {
      const sheet = ofDrawings.find((row) => row.recordId === file.drawingRevisionId);
      return sheet?.sha256 == null
        ? undefined
        : { documentVersionId: sheet.documentVersionId, fileSha256: sheet.sha256 };
    }
    const own = stored.find(
      (row) =>
        row.id === file.attachmentId &&
        row.recordType === file.recordType &&
        row.recordId === file.recordId &&
        row.status === 'clean',
    );
    return own?.sha256 == null ? undefined : { documentVersionId: own.id, fileSha256: own.sha256 };
  };
  return files.map((file) => {
    const found = find(file);
    if (found === undefined) throw notReady();
    return { file, ...found };
  });
}

/** A drawing is listed as its revision, so that its readers and its register see it. */
const listedAs = (file: RecordIssueFile) =>
  file.source === 'drawing'
    ? { recordType: DRAWING_REVISION_RECORD_TYPE, recordId: file.drawingRevisionId }
    : { recordType: file.recordType, recordId: file.recordId };

const itemOf = ({ file, documentVersionId, fileSha256 }: SentFile): TransmittalItem => ({
  ...listedAs(file),
  documentVersionId,
  fileSha256,
  revisionRef: file.revisionRef,
});

export function recordIssueSource(
  issuer: Pick<TransmittalIssuer, 'issueByHand'>,
): RecordTransmittalSource {
  return {
    async issueForRecord(tx, issue: RecordIssue) {
      const { tenantId, projectId, fromOrgId, userId } = issue;
      const recipients = await assertAddressable(
        tx,
        { projectId, orgId: fromOrgId },
        issue.recipients,
      );
      const sent = await resolve(tx, issue.files);
      await assertEntitled(
        tx,
        sent.filter(({ file }) => file.source === 'drawing').map(itemOf),
        recipients,
      );
      // One version is listed once, however many records name it.
      const items = new Map(sent.map((s) => [s.documentVersionId, itemOf(s)]));
      const names = new Map(
        sent.map(({ file }) => [listedAs(file).recordId, { number: file.ref, title: file.title }]),
      );
      const transmittalId = await issuer.issueByHand(
        tx,
        { userId },
        {
          tenantId,
          projectId,
          fromOrgId,
          origin: 'manual',
          purpose: 'for_record',
          items: [...items.values()],
          recipients,
          names,
        },
      );
      return { transmittalId, files: sent };
    },
  };
}
