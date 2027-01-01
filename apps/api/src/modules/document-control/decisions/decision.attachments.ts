import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { clientDecisions, locationNodes } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  AttachableRecordType,
  RecordScope,
} from '../../attachments/attachable-record-registry.js';
import { DECISION_RECORD_TYPE } from './decision.schema.js';

/** The decision a file hangs on, as far as row security lets the bound company see it. */
async function fileParent(
  tx: TenantTransaction,
  projectId: string,
  id: string,
  { lock }: { lock: boolean },
) {
  const query = tx
    .select({
      ownerOrgId: clientDecisions.ownerOrgId,
      status: clientDecisions.status,
      disciplineCode: clientDecisions.disciplineCode,
      locationPath: locationNodes.path,
      createdBy: clientDecisions.createdBy,
    })
    .from(clientDecisions)
    .leftJoin(locationNodes, eq(locationNodes.id, clientDecisions.locationNodeId))
    .where(and(eq(clientDecisions.projectId, projectId), eq(clientDecisions.id, id)));
  const [row] = lock ? await query.for('update', { of: clientDecisions }) : await query;
  return row;
}

/**
 * Files on a decision: pictures, data sheets and what supports the question. The company that asks
 * adds them while the decision is a draft or returned to it; what each one is, is said afterwards.
 */
export function decisionFiles(database: Database): AttachableRecordType {
  return {
    recordType: DECISION_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'client_decision:view',
    parentWritePermission: 'client_decision:edit',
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
          // The company sees the row only because it holds a grant on it. Adding is still the
          // owner's alone: `admitFile` names the owner.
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
        : {
            ownerOrgId: row.ownerOrgId,
            open: row.status === 'draft' || row.status === 'returned',
          };
    },
  };
}
