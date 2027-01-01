/** Files of a visit: the authority's report and photos of what it found. */
import type { Database } from '../../../platform/database/database.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { registerResource } from '../register/authority.access.js';
import { type AuthorityVisitRepository, VISIT_RECORD_TYPE } from './inspection.repository.js';

const OPEN: ReadonlySet<string> = new Set(['requested', 'scheduled', 'held']);

export function visitAttachments(
  database: Pick<Database, 'withScope'>,
  visits: AuthorityVisitRepository,
): AttachableRecordType {
  return {
    recordType: VISIT_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'authority_inspection:view',
    parentWritePermission: 'authority_inspection:record_result',
    // Only the visit host adds the authority's report and photos, and only until the result is in.
    takesFiles: ({ tenantId, projectId, partyOrgId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const visit = await visits.find(tx, projectId, id);
        return visit !== null && visit.hostOrgId === partyOrgId && OPEN.has(visit.status);
      }),
    resolve: ({ tenantId, projectId, principal }, id) => {
      // Without the person nothing can be decided, so the record does not exist for them.
      if (principal === undefined) return undefined;
      return database.withScope({ tenantId, projectId }, async (tx) =>
        (await visits.find(tx, projectId, id)) === null
          ? undefined
          : registerResource(principal, projectId),
      );
    },
  };
}
