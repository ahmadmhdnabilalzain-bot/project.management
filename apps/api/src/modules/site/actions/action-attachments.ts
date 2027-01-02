/** Files of an action: the evidence of the company that reports it done (ledger L-016, L-083). */
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import type { Database } from '../../../platform/database/database.js';
import { reportsFor } from './actions.access.js';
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
          resourceType: 'meeting_action_file',
          dimensions: 'none',
        };
      });
    },
    // Only who may report the action adds a file, and only while the action is with its company.
    admitFile: async (tx, { projectId, recordId, principal }) => {
      // A row lock is an update to the database: another company's row is not found with one.
      const action = await actions.find(tx, projectId, recordId, { lock: true });
      if (action === undefined || !reportsFor(principal, projectId, action)) return undefined;
      return {
        ownerOrgId: action.ownerOrgId,
        open: isWithResponsible(action.status as 'open'),
        guestMayAdd: true,
      };
    },
  };
}
