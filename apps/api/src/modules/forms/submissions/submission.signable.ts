import type { FormDefinition } from '@pm/forms';
import { canonicalBytes } from '@pm/signature-core';
import { and, eq } from 'drizzle-orm';
import {
  formSubmissionRevisions,
  formSubmissions,
  grtAttachments,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { SignableRecord, SignableRecordPort } from '../../signatures/ports.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';
import { answerFileIds } from './submission.answers.js';
import type { SubmissionContent } from './submission.content.js';
import type { SubmissionListRow, SubmissionRepository } from './submission.repository.js';

const SNAPSHOT_SCHEMA_VERSION = 1;

/** What signing a draft would submit: its answers as they would be stored, and its files. */
export async function signableSubmission(
  tx: TenantTransaction,
  content: SubmissionContent,
  row: SubmissionListRow,
  at: Date,
): Promise<SignableRecord> {
  const checked = await content.check(tx, row, row.draftValues ?? {}, 'lock', at);
  const definition = row.document as FormDefinition;
  const revisionNo = row.revisionNo + 1;
  return {
    recordType: FORM_SUBMISSION_RECORD_TYPE,
    recordId: row.id,
    ref: row.ref,
    projectId: row.projectId,
    rowVersion: row.rowVersion,
    snapshot: canonicalBytes({
      versionId: row.versionId,
      documentSha256: row.documentSha256,
      revisionNo,
      correctionReason: row.correctionReason,
      values: checked.values,
    }),
    snapshotSchemaVersion: SNAPSHOT_SCHEMA_VERSION,
    attachments: checked.files.map((file) => ({
      documentVersionId: file.id,
      sha256: file.sha256,
      role: 'form_file',
    })),
    // The company that fills a form in sees the whole of it: no field is masked.
    fullyVisible: true,
    context: { workflowInstanceId: null, stepId: null, cycle: null, outcome: null },
    intents: row.status === 'draft' ? ['certify'] : [],
    shown: {
      revisionNo,
      title: definition.title,
      fileNames: new Map(checked.files.map((file) => [file.id, file.fileName])),
    },
  };
}

/** The project of a form, as far as row security lets the bound company see it. */
export async function projectOfSubmission(
  tx: TenantTransaction,
  id: string,
): Promise<string | undefined> {
  const [own] = await tx
    .select({ projectId: formSubmissions.projectId })
    .from(formSubmissions)
    .where(eq(formSubmissions.id, id));
  if (own !== undefined) return own.projectId;
  // Another company's form, which is read through what was submitted.
  const [shared] = await tx
    .select({ projectId: formSubmissionRevisions.projectId })
    .from(formSubmissionRevisions)
    .where(eq(formSubmissionRevisions.submissionId, id))
    .limit(1);
  return shared?.projectId;
}

/** How the signing service reads a form, for the challenge and again under lock at the commit. */
export function submissionSigningPort(
  repository: Pick<SubmissionRepository, 'find' | 'findShared' | 'revisions'>,
  content: SubmissionContent,
  projectOf: typeof projectOfSubmission,
  clock: Clock,
): SignableRecordPort {
  return {
    recordType: FORM_SUBMISSION_RECORD_TYPE,
    recordClass: 'GRT',
    // A filled-in form carries no amount. It has no `reading` yet, so no route revokes it.
    revocationApprovals: 1,
    load: async (tx, { recordId, forUpdate }) => {
      const projectId = await projectOf(tx, recordId);
      if (projectId === undefined) return undefined;
      const row = await repository.find(tx, projectId, recordId, { lock: forUpdate });
      return row === undefined ? undefined : signableSubmission(tx, content, row, clock.now());
    },
    // A signature of a form is of no workflow step, so the step it is asked with says nothing.
    // The files of every revision stay on record: a later correction adds to them and drops none.
    storedFiles: async (tx, { recordId }) => {
      const projectId = await projectOf(tx, recordId);
      const row =
        projectId &&
        ((await repository.find(tx, projectId, recordId)) ??
          (await repository.findShared(tx, projectId, recordId)));
      if (!row) return undefined;
      // A file that no revision names was never part of the record: it is not "added after".
      const named = new Set(
        (await repository.revisions(tx, recordId)).flatMap(({ values }) =>
          answerFileIds(row.document as FormDefinition, values),
        ),
      );
      const files = await tx
        .select({ id: grtAttachments.id, sha256: grtAttachments.sha256 })
        .from(grtAttachments)
        .where(
          and(
            eq(grtAttachments.recordType, FORM_SUBMISSION_RECORD_TYPE),
            eq(grtAttachments.recordId, recordId),
            eq(grtAttachments.status, 'clean'),
          ),
        );
      const stored = files.flatMap(({ id, sha256 }) =>
        sha256 === null ? [] : [[id, sha256] as const],
      );
      return {
        blobSha256: Object.fromEntries(stored),
        currentDocumentVersionIds: stored.map(([id]) => id).filter((id) => named.has(id)),
      };
    },
  };
}
