/**
 * The files of a transmittal: its sheet and, for a hand-over on paper, the print pack, both made by
 * the worker. Nobody adds a file, and they are read by whoever may read the transmittal.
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
    // A person's discipline and location limits are those of everything the sheet lists.
    resolve: async ({ tenantId, projectId, partyOrgId, principal }, id) => {
      if (partyOrgId === undefined || principal === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const [row] = await tx
          .select({ ownerOrgId: transmittals.ownerOrgId })
          .from(transmittals)
          .where(and(eq(transmittals.projectId, projectId), eq(transmittals.id, id)));
        if (row === undefined) return undefined;
        const records = await repository.itemScopes(tx, [id]);
        if (!transmittalAccess(principal, projectId).mayView(records)) return undefined;
        // Every listed record passed. The attachment rules judge one trade and area, so they
        // are given those of one that did: without any, a limited person is refused outright.
        const { disciplineCode = null, locationPath = null } = records[0] ?? {};
        return {
          tenantId,
          projectId,
          id,
          ownerOrgId: row.ownerOrgId,
          assignedOrgId: partyOrgId,
          ...(disciplineCode === null ? {} : { discipline: disciplineCode }),
          ...(locationPath === null ? {} : { locationPath }),
        };
      });
    },
    admitFile: () => Promise.resolve(undefined),
  };
}
