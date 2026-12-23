/**
 * Files of a blocker: photos of what holds the work up. A file is as private as its blocker, so
 * the same two checks as a read apply: the company is within reach, and the person's role allows
 * the blocker where it sits. Whoever may raise may add one.
 */
import { decide } from '@pm/policy';
import type { Database } from '../../platform/database/database.js';
import type { AttachableRecordType } from '../attachments/attachable-record-registry.js';
import type { BlockerRepository } from './blocker.repository.js';
import { blockerResources, standingOf } from './blocker.visibility.js';

export const BLOCKER_RECORD_TYPE = 'blocker';

export function blockerAttachments(
  database: Pick<Database, 'withScope'>,
  repository: BlockerRepository,
): AttachableRecordType {
  return {
    recordType: BLOCKER_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'blocker:view',
    parentWritePermission: 'blocker:create',
    takesFiles: async ({ tenantId, projectId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const status = await repository.statusOf(tx, projectId, id);
        return status === 'open' || status === 'resolved';
      }),
    resolve: ({ tenantId, projectId, partyOrgId, principal }, id) => {
      // Without them nothing can be decided, so the record does not exist for this request.
      if (partyOrgId === undefined || principal === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const members = await repository.members(tx, projectId, [partyOrgId]);
        const standing = standingOf(members.filter((member) => member.accessMode === 'user'));
        if (standing === null) return undefined;
        const reach = { orgId: partyOrgId, oversees: standing.oversees };
        const place = await repository.placeOfReachable(tx, projectId, id, reach);
        if (place === null) return undefined;
        const readings = blockerResources(principal, projectId, place);
        const viewable = (resource: (typeof readings)[number]) =>
          decide({ principal, permission: 'blocker:view', resource }).effect === 'allow';
        return readings.find(viewable) ?? readings[0];
      });
    },
  };
}
