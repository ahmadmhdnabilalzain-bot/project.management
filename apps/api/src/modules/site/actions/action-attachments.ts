/** Files of an action: the evidence of the company that reports it done (ledger L-016, L-083). */
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import type { Database } from '../../../platform/database/database.js';
import { ActionsRepository } from './actions.repository.js';
import { isWithResponsible } from './domain/action-state.js';

const actions = new ActionsRepository();

export function meetingActionFiles(database: Pick<Database, 'withScope'>): AttachableRecordType {
  return {
    recordType: 'meeting_action',
    recordClass: 'GRT',
    parentViewPermission: 'meeting_action:view',
    parentWritePermission: 'meeting_action:edit',
    resolve: async ({ tenantId, projectId, partyOrgId }, actionId) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const action = await actions.find(tx, projectId, actionId);
        if (action === undefined) return undefined;
        return {
          tenantId,
          projectId,
          id: actionId,
          ownerOrgId: action.ownerOrgId,
          // The row is seen only through a grant; `admitFile` says who may add to it.
          assignedOrgId: partyOrgId,
          createdBy: action.createdBy,
          resourceType: 'meeting',
          dimensions: 'none',
        };
      });
    },
    // Only the company asked adds a file, and only while the action is with it.
    admitFile: async (tx, { projectId, recordId, partyOrgId }) => {
      const seen = await actions.find(tx, projectId, recordId);
      if (seen?.assigneeOrgId !== partyOrgId) return undefined;
      const action = await actions.find(tx, projectId, recordId, { lock: true });
      if (action === undefined) return undefined;
      return {
        ownerOrgId: action.ownerOrgId,
        open: isWithResponsible(action.status as 'open'),
        guestMayAdd: true,
      };
    },
  };
}
