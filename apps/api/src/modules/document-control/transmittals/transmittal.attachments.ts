/**
 * The one file of a transmittal: its sheet, made by the worker. Nobody adds a file, and it is read
 * by whoever may read the transmittal.
 */
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { transmittals } from '../../../platform/database/schema/index.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { transmittalAccess } from './transmittal.access.js';
import { TransmittalRepository } from './transmittal.repository.js';
import { TRANSMITTAL_RECORD_TYPE } from './transmittal.schema.js';

export function transmittalSheetFiles(database: Database): AttachableRecordType {
  const repository = new TransmittalRepository();
  return {
    recordType: TRANSMITTAL_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'transmittal:view',
    parentWritePermission: 'transmittal:create',
    resolve: async ({ tenantId, projectId, partyOrgId }, id) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const [row] = await tx
          .select({ ownerOrgId: transmittals.ownerOrgId })
          .from(transmittals)
          .where(and(eq(transmittals.projectId, projectId), eq(transmittals.id, id)));
        return row === undefined
          ? undefined
          : { tenantId, projectId, id, ownerOrgId: row.ownerOrgId, assignedOrgId: partyOrgId };
      });
    },
    // A person's discipline and location limits are those of what the sheet lists.
    mayReadFile: async ({ tenantId, projectId, partyOrgId, principal }, fileId) => {
      if (partyOrgId === undefined || principal === undefined) return false;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const recordId = await repository.recordOfSheet(tx, fileId);
        if (recordId === undefined) return false;
        const records = await repository.itemScopes(tx, [recordId]);
        return transmittalAccess(principal, projectId).mayView(records);
      });
    },
    admitFile: () => Promise.resolve(undefined),
  };
}
