/**
 * The certificate or report itself. Everyone who reads the record reads its files; only the company
 * that recorded it adds one: the contractor with `wir:create`, a consultant as its author.
 */
import type { Database } from '../../../platform/database/database.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { anywhereResource } from '../inspections/inspection.access.js';
import type { ExternalRecordRepository } from './external-record.repository.js';
import { EXTERNAL_RECORD_TYPE } from './external-record.service.js';

export function externalRecordAttachments(
  database: Pick<Database, 'withScope'>,
  repository: ExternalRecordRepository,
): AttachableRecordType {
  const found = async (scope: { tenantId: string; projectId: string }, id: string) => {
    const { tenantId, projectId } = scope;
    const row = await database.withScope({ tenantId, projectId }, (tx) => repository.find(tx, id));
    return row?.projectId === projectId ? row : null;
  };
  return {
    recordType: EXTERNAL_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'wir:view',
    parentWritePermission: 'wir:create',
    author: {
      permission: 'wir:inspect',
      holds: async (scope, id, userId) => {
        const row = await found(scope, id);
        return row?.createdBy === userId && row.ownerOrgId === scope.partyOrgId;
      },
    },
    // Another company's people may hold `wir:create` too: the record takes only its owner's files.
    takesFiles: async (scope, id) => (await found(scope, id))?.ownerOrgId === scope.partyOrgId,
    resolve: async (scope, id) => {
      const { principal, projectId } = scope;
      if (principal === undefined) return undefined;
      const row = await found(scope, id);
      if (row === null) return undefined;
      const anywhere = anywhereResource(principal, projectId, 'wir:view');
      return { ...anywhere, ownerOrgId: row.ownerOrgId };
    },
  };
}
