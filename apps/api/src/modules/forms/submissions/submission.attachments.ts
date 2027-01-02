import type { FormDefinition } from '@pm/forms';
import type { Principal } from '@pm/policy';
import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import {
  formSubmissions,
  grtAttachments,
  locationNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  AttachableRecordType,
  RecordScope,
} from '../../attachments/attachable-record-registry.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';
import { may, mayAt, submissionDimensions } from './submission.access.js';
import { answerFileIds } from './submission.answers.js';
import { SubmissionRepository } from './submission.repository.js';
import { asSeen, type SeenSubmission } from './submission.sharing.js';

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

/**
 * Which of `fileIds` the person may open: every file of their company's own forms, and of another
 * company's only those a submitted revision names. The places are checked again here, against the
 * revisions that name the files: a correction may have moved the form since the record was resolved.
 */
async function readable(
  tx: TenantTransaction,
  repository: SubmissionRepository,
  { projectId, principal }: { readonly projectId: string; readonly principal: Principal },
  fileIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const files = await tx
    .select({ id: grtAttachments.id, submissionId: grtAttachments.recordId })
    .from(grtAttachments)
    .where(
      and(
        inArray(grtAttachments.id, [...fileIds]),
        eq(grtAttachments.recordType, FORM_SUBMISSION_RECORD_TYPE),
      ),
    );
  const open = new Set<string>();
  // In turn: one connection, and a list holds the files of one form.
  for (const submissionId of new Set(files.map((file) => file.submissionId))) {
    const seen = await asSeen(tx, repository, projectId, submissionId);
    if (
      seen === undefined ||
      !mayAt(principal, 'form_submission:view', projectId, seen.row, seen.placePaths)
    ) {
      continue;
    }
    const named = namedFiles(seen);
    for (const file of files) {
      if (file.submissionId === submissionId && (named === 'all' || named.has(file.id))) {
        open.add(file.id);
      }
    }
  }
  return open;
}

/** `all` for the company's own form, which alone comes without the revisions it was read from. */
function namedFiles({ row, revisions }: SeenSubmission): 'all' | ReadonlySet<string> {
  if (revisions === undefined) return 'all';
  const definition = row.document as FormDefinition;
  return new Set(revisions.flatMap(({ values }) => answerFileIds(definition, values)));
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
    readableFiles: async ({ tenantId, projectId, partyOrgId, principal }: RecordScope, fileIds) => {
      if (partyOrgId === undefined || principal === undefined || fileIds.length === 0) {
        return new Set<string>();
      }
      return database.withScope({ tenantId, projectId, partyOrgId }, (tx) =>
        readable(tx, repository, { projectId, principal }, fileIds),
      );
    },
    resolve: async ({ tenantId, projectId, partyOrgId, principal }: RecordScope, id) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        // Another company's form is judged by what was submitted, never by an open draft.
        const seen = await asSeen(tx, repository, projectId, id);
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
