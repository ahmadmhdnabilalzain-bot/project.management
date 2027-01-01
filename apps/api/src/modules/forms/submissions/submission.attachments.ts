import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { formSubmissions, locationNodes } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  AttachableRecordType,
  RecordScope,
} from '../../attachments/attachable-record-registry.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';
import { submissionDimensions } from './submission.access.js';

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
 * Photographs and files of a filled-in form. Added while it is a draft; no route removes a file,
 * so what a submitted revision points at stays.
 */
export function formSubmissionFiles(database: Database): AttachableRecordType {
  return {
    recordType: FORM_SUBMISSION_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'form_submission:view',
    parentWritePermission: 'form_submission:edit',
    resolve: async ({ tenantId, projectId, partyOrgId }: RecordScope, id) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const row = await fileParent(tx, projectId, id, { lock: false });
        if (row === undefined) return undefined;
        return {
          tenantId,
          projectId,
          id,
          ownerOrgId: row.ownerOrgId,
          assignedOrgId: partyOrgId,
          ...(row.createdBy === null ? {} : { createdBy: row.createdBy }),
          ...submissionDimensions(row),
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
