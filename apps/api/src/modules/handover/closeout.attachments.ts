/**
 * Files of a close-out item. Only the company that provides the item adds one, and only while the
 * item still takes files: what was submitted stays as it was.
 */
import type { Database } from '../../platform/database/database.js';
import type { AttachableRecordType } from '../attachments/attachable-record-registry.js';
import * as repository from './closeout-item.repository.js';
import { isEditable } from './domain/item-rules.js';
import { CLOSEOUT_ITEM_RECORD_TYPE } from './persistence/schema.js';

export function closeoutAttachments(database: Pick<Database, 'withScope'>): AttachableRecordType {
  return {
    recordType: CLOSEOUT_ITEM_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'closeout:view',
    parentWritePermission: 'closeout:edit',
    takesFiles: ({ tenantId, projectId, partyOrgId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const item = await repository.findItem(tx, id);
        return item !== undefined && item.ownerOrgId === partyOrgId && isEditable(item.status);
      }),
    resolve: ({ tenantId, projectId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const item = await repository.findItem(tx, id);
        return item === undefined
          ? undefined
          : { tenantId, projectId, ownerOrgId: item.ownerOrgId };
      }),
  };
}
