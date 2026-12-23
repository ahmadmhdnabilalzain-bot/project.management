import type { ResourceContext } from '@pm/policy';
import type { AttachableRecordType } from '../attachments/attachable-record-registry.js';
import type { Database } from '../../platform/database/database.js';
import type { BlockerRepository } from './blocker.repository.js';
import { standingOf } from './blocker.visibility.js';

/**
 * Photos of a blocker. A file is as private as its blocker: the company half of the visibility
 * contract is applied here, and the policy then decides on the location and the discipline. A role
 * limited to a discipline reads no files of a blocker that has none: it fails closed. Whoever
 * raised a blocker adds and reads its photos even without the register permissions, while it is
 * open and unacknowledged and they still act for the company that raised it.
 */
export function blockerFiles(
  database: Pick<Database, 'withScope'>,
  repository: BlockerRepository,
): AttachableRecordType {
  return {
    recordType: 'blocker',
    recordClass: 'WSH',
    parentViewPermission: 'blocker:view',
    parentWritePermission: 'blocker:edit',
    // A foreman raises blockers and reads no register: the photos of their own stay theirs until
    // the company that holds the blocker acts on it.
    author: {
      permission: 'blocker:create',
      holds: ({ tenantId, projectId, partyOrgId }, recordId, userId) =>
        database.withScope({ tenantId, projectId }, async (tx) => {
          const record = await repository.authorship(tx, projectId, recordId);
          return (
            record !== null &&
            record.createdBy === userId &&
            record.ownerOrgId === partyOrgId &&
            record.untouched
          );
        }),
    },
    resolve: ({ tenantId, projectId, partyOrgId }, recordId) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope(
        { tenantId, projectId },
        async (tx): Promise<ResourceContext | undefined> => {
          const members = await repository.members(tx, projectId, [partyOrgId]);
          const standing = standingOf(members.filter((member) => member.accessMode === 'user'));
          if (standing === null) return undefined;
          const found = await repository.placement(tx, projectId, recordId, {
            orgId: partyOrgId,
            oversees: standing.oversees,
          });
          if (found === null) return undefined;
          return {
            tenantId,
            projectId,
            id: recordId,
            ownerOrgId: partyOrgId,
            assignedOrgId: partyOrgId,
            ...(found.locationPath === null ? {} : { locationPath: found.locationPath }),
            ...(found.discipline === null ? {} : { discipline: found.discipline }),
          };
        },
      );
    },
  };
}
