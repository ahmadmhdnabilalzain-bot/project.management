/** Files of a requirement: the certificates and their supporting papers. */
import type { Database } from '../../../platform/database/database.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { registerResource } from './authority.access.js';
import type { AuthorityRegisterRepository } from './authority-register.repository.js';
import { AUTHORITY_REQUIREMENT_RECORD_TYPE } from './authority-waiver.registration.js';

export function authorityAttachments(
  database: Pick<Database, 'withScope'>,
  repository: AuthorityRegisterRepository,
): AttachableRecordType {
  return {
    recordType: AUTHORITY_REQUIREMENT_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'noc:view',
    parentWritePermission: 'noc:create',
    takesFiles: ({ tenantId, projectId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const row = await repository.find(tx, projectId, id);
        return row?.decision === 'open';
      }),
    resolve: ({ tenantId, projectId, principal }, id) => {
      // Without the person nothing can be decided, so the record does not exist for them.
      if (principal === undefined) return undefined;
      return database.withScope({ tenantId, projectId }, async (tx) =>
        (await repository.find(tx, projectId, id)) === null
          ? undefined
          : registerResource(principal, projectId),
      );
    },
  };
}
