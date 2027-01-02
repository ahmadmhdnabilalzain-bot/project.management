/**
 * The scanned documents of a permit: method statement, plans and certificate. A file is as private
 * as its permit, and it is added only while the permit still takes changes.
 */
import type { Database } from '../../../platform/database/database.js';
import { systemClock } from '../../../platform/events/clock.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { seesWhole } from './domain/parties.js';
import { readingFor } from '../hse.access.js';
import { canSee } from './permit.access.js';
import type { PermitRepository } from './permit.repository.js';
import { PERMIT_RECORD_TYPE } from './permit.transitions.js';

export function permitAttachments(
  database: Pick<Database, 'withScope'>,
  repository: PermitRepository,
): AttachableRecordType {
  return {
    recordType: PERMIT_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'ptw:view',
    parentWritePermission: 'ptw:edit',
    // Only the permit's own company adds a file, and only while it may still change the permit.
    takesFiles: ({ tenantId, projectId, partyOrgId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const permit = await repository.find(tx, id);
        if (permit === null || permit.ownerOrgId !== partyOrgId) return false;
        // A draft whose time has passed is expired before the sweep has written it down.
        if (permit.validTo <= systemClock.now()) return false;
        return permit.status === 'requested' || permit.status === 'rejected';
      }),
    resolve: ({ tenantId, projectId, partyOrgId, principal }, id, purpose) => {
      // Without them nothing can be decided, so the record does not exist for this request.
      if (partyOrgId === undefined || principal === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const permit = await repository.find(tx, id);
        // No documents for a company that reads only what its safety needs.
        if (
          permit?.projectId !== projectId ||
          !canSee(principal, projectId, permit) ||
          !seesWhole(principal, permit.ownerOrgId)
        ) {
          return undefined;
        }
        // A role limited to trades holds the permit's rights under one of its own.
        return readingFor(principal, projectId, permit, [
          purpose === 'write' ? 'ptw:edit' : 'ptw:view',
        ]);
      });
    },
  };
}
