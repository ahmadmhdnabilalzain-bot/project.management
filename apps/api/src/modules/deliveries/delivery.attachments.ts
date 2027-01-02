/**
 * The photo or scan of the delivery note and photos of the goods. Whoever reads the delivery reads
 * its files; only the company that recorded it adds one.
 */
import type { Database } from '../../platform/database/database.js';
import type { AttachableRecordType } from '../attachments/attachable-record-registry.js';
import { deliveryResource, deliveryScope } from './delivery.access.js';
import { DELIVERY_RECORD_TYPE, type DeliveryRepository } from './delivery.repository.js';

export function deliveryAttachments(
  database: Pick<Database, 'withScope'>,
  repository: DeliveryRepository,
): AttachableRecordType {
  return {
    recordType: DELIVERY_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'delivery:view',
    parentWritePermission: 'delivery:edit',
    takesFiles: async ({ tenantId, projectId, partyOrgId }, id) => {
      const row = await database.withScope({ tenantId, projectId }, (tx) =>
        repository.find(tx, projectId, id, null),
      );
      return row !== null && row.ownerOrgId === partyOrgId && row.status !== 'cancelled';
    },
    resolve: async ({ principal, tenantId, projectId }, id) => {
      if (principal === undefined) return undefined;
      const row = await database.withScope({ tenantId, projectId }, (tx) =>
        repository.find(tx, projectId, id, deliveryScope(principal)),
      );
      return row === null ? undefined : deliveryResource(principal, projectId, row.ownerOrgId);
    },
  };
}
