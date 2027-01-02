import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { correspondence, locationNodes } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  AttachableRecordType,
  RecordScope,
} from '../../attachments/attachable-record-registry.js';
import { CORRESPONDENCE_RECORD_TYPE } from './correspondence.schema.js';

/** The record a file hangs on, as far as row security lets the bound company see it. */
async function fileParent(
  tx: TenantTransaction,
  projectId: string,
  id: string,
  { lock }: { lock: boolean },
) {
  const query = tx
    .select({
      ownerOrgId: correspondence.ownerOrgId,
      state: correspondence.state,
      disciplineCode: correspondence.disciplineCode,
      locationPath: locationNodes.path,
      createdBy: correspondence.createdBy,
    })
    .from(correspondence)
    .leftJoin(locationNodes, eq(locationNodes.id, correspondence.locationNodeId))
    .where(and(eq(correspondence.projectId, projectId), eq(correspondence.id, id)));
  const [row] = lock ? await query.for('update', { of: correspondence }) : await query;
  return row;
}

/**
 * Files on an instruction, letter or memo. The company that writes adds them while it is a draft;
 * once sent they are fixed with it, and everyone who reads the record reads them.
 */
export function correspondenceFiles(database: Database): AttachableRecordType {
  return {
    recordType: CORRESPONDENCE_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'correspondence:view',
    parentWritePermission: 'correspondence:edit',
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
          // Seen only through a grant. Adding stays the writer's: `admitFile` names the owner.
          assignedOrgId: partyOrgId,
          ...(row.createdBy === null ? {} : { createdBy: row.createdBy }),
          ...(row.disciplineCode === null ? {} : { discipline: row.disciplineCode }),
          ...(row.locationPath === null ? {} : { locationPath: row.locationPath }),
        };
      });
    },
    admitFile: async (tx, { projectId, recordId }) => {
      const row = await fileParent(tx, projectId, recordId, { lock: true });
      return row === undefined
        ? undefined
        : { ownerOrgId: row.ownerOrgId, open: row.state === 'draft' };
    },
  };
}
