import type { FormDefinition } from '@pm/forms';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import {
  formSubmissionRevisions,
  formSubmissions,
  formVersion,
  grtAttachments,
  locationNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  AttachableRecordType,
  RecordScope,
} from '../../attachments/attachable-record-registry.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';
import { may, submissionDimensions } from './submission.access.js';
import { answerFileIds } from './submission.answers.js';
import { SubmissionRepository } from './submission.repository.js';
import { asSeenBy } from './submission.sharing.js';

/** The form a file hangs on, as far as row security lets the bound company see it. */
async function fileParent(
  tx: TenantTransaction,
  projectId: string,
  id: string,
  { lock }: { lock: boolean },
) {
  const query = tx
    .select({
      ownerOrgId: formSubmissions.ownerOrgId,
      status: formSubmissions.status,
      locationPath: locationNodes.path,
      createdBy: formSubmissions.createdBy,
    })
    .from(formSubmissions)
    .leftJoin(locationNodes, eq(locationNodes.id, formSubmissions.locationNodeId))
    .where(and(eq(formSubmissions.projectId, projectId), eq(formSubmissions.id, id)));
  const [row] = lock ? await query.for('update', { of: formSubmissions }) : await query;
  return row;
}

/** A company's own uploads, and for the others what a submitted revision names. */
async function readable(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
  fileId: string,
): Promise<boolean> {
  const [file] = await tx
    .select({
      submissionId: formSubmissions.id,
      ownerOrgId: formSubmissions.ownerOrgId,
      definition: formVersion.document,
    })
    .from(grtAttachments)
    .innerJoin(formSubmissions, eq(formSubmissions.id, grtAttachments.recordId))
    .innerJoin(formVersion, eq(formVersion.id, formSubmissions.versionId))
    .where(
      and(
        eq(grtAttachments.id, fileId),
        eq(grtAttachments.recordType, FORM_SUBMISSION_RECORD_TYPE),
        eq(formSubmissions.projectId, projectId),
      ),
    );
  if (file === undefined) return false;
  if (file.ownerOrgId === orgId) return true;
  const revisions = await tx
    .select({ values: formSubmissionRevisions.values })
    .from(formSubmissionRevisions)
    .where(eq(formSubmissionRevisions.submissionId, file.submissionId));
  const definition = file.definition as FormDefinition;
  return revisions.some(({ values }) => answerFileIds(definition, values).includes(fileId));
}

/**
 * Photographs and files of a filled-in form. Added while it is a draft; no route removes a file,
 * so what a submitted revision points at stays.
 */
export function formSubmissionFiles(database: Database): AttachableRecordType {
  const repository = new SubmissionRepository();
  return {
    recordType: FORM_SUBMISSION_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'form_submission:view',
    parentWritePermission: 'form_submission:edit',
    // Another company sees the files a submitted revision names, never one of an open draft.
    mayReadFile: async ({ tenantId, projectId, partyOrgId }: RecordScope, fileId) => {
      if (partyOrgId === undefined) return false;
      return database.withScope({ tenantId, projectId, partyOrgId }, (tx) =>
        readable(tx, projectId, partyOrgId, fileId),
      );
    },
    resolve: async ({ tenantId, projectId, partyOrgId, principal }: RecordScope, id) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const stored = await repository.find(tx, projectId, id);
        // Another company's form is judged by what was submitted, never by an open draft.
        const seen = stored && (await asSeenBy(tx, repository, partyOrgId, stored));
        if (seen === undefined) return undefined;
        const { row, placePaths } = seen;
        // One answer for the whole record: a place the person may not see decides it.
        const locationPath =
          placePaths.find(
            (path) =>
              principal !== undefined &&
              !may(principal, 'form_submission:view', projectId, { ...row, locationPath: path }),
          ) ?? row.locationPath;
        return {
          tenantId,
          projectId,
          id,
          ownerOrgId: row.ownerOrgId,
          assignedOrgId: partyOrgId,
          ...(row.createdBy === null ? {} : { createdBy: row.createdBy }),
          ...submissionDimensions({ ...row, locationPath }),
        };
      });
    },
    admitFile: async (tx, { projectId, recordId }) => {
      const row = await fileParent(tx, projectId, recordId, { lock: true });
      return row === undefined
        ? undefined
        : { ownerOrgId: row.ownerOrgId, open: row.status === 'draft' };
    },
  };
}
