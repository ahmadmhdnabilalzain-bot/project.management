import type {
  FormSubmissionDetail,
  FormSubmissionRevision,
  FormSubmissionSummary,
} from '@pm/contracts';
import type { FormDefinition } from '@pm/forms';
import type { Principal } from '@pm/policy';
import type { RevisionRow, Submission } from './submission.repository.js';

export function toSummary(row: Submission): FormSubmissionSummary {
  return {
    id: row.id,
    ref: row.ref,
    status: row.status,
    definitionId: row.definitionId,
    versionId: row.versionId,
    versionNumber: row.versionNumber,
    formKey: row.formKey,
    formKind: row.formKind,
    title: (row.document as FormDefinition).title,
    revisionNo: row.revisionNo,
    ownerOrgId: row.ownerOrgId,
    locationNodeId: row.locationNodeId,
    createdAt: row.createdAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    rowVersion: row.rowVersion,
  };
}

const toRevision = (row: RevisionRow): FormSubmissionRevision => ({
  revisionNo: row.revisionNo,
  submittedAt: row.submittedAt.toISOString(),
  submittedByUserId: row.submittedBy,
  correctionReason: row.correctionReason,
  values: row.values,
  sha256: row.sha256,
  signatureEventId: row.signatureEventId,
});

export function toDetail(
  row: Submission,
  revisions: readonly RevisionRow[],
  places: FormSubmissionDetail['places'],
  principal: Principal,
): FormSubmissionDetail {
  return {
    places,
    ...toSummary(row),
    document: row.document as Record<string, unknown>,
    values: row.draftValues ?? revisions.at(-1)?.values ?? {},
    revisions: revisions.map(toRevision),
    isMine: row.ownerOrgId === principal.orgId,
  };
}
