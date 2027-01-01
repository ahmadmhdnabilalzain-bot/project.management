/**
 * The scanned notice of a penalty. Its record is the visit, so it can be uploaded before the
 * penalty is typed. A notice states the amount, so only those the amount is granted to read it;
 * everyone else neither downloads it nor sees its name (L-061).
 */
import type { Database } from '../../../platform/database/database.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { amountParties } from '../domain/penalty-parties.js';
import type { AuthorityVisitRepository } from '../inspections/inspection.repository.js';
import { registerResource } from '../register/authority.access.js';
import { takesPenalty } from './penalty.access.js';
import {
  type AuthorityPenaltyRepository,
  PENALTY_NOTICE_RECORD_TYPE,
} from './penalty.repository.js';

export function penaltyNoticeAttachments(
  database: Pick<Database, 'withScope'>,
  visits: AuthorityVisitRepository,
  penalties: AuthorityPenaltyRepository,
): AttachableRecordType {
  return {
    recordType: PENALTY_NOTICE_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'authority_inspection:view',
    parentWritePermission: 'authority_inspection:record_result',
    takesFiles: ({ tenantId, projectId, partyOrgId }, inspectionId) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const visit = await visits.find(tx, projectId, inspectionId);
        return visit !== null && visit.hostOrgId === partyOrgId && takesPenalty(visit);
      }),
    mayReadFile: ({ tenantId, projectId, partyOrgId }, fileId) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const file = await penalties.noticeFile(tx, projectId, fileId);
        if (file === null || partyOrgId === undefined) return false;
        const visit = await visits.find(tx, projectId, file.inspectionId);
        if (visit === null) return false;
        const cited = await penalties.citing(tx, projectId, fileId);
        const granted = amountParties(
          await penalties.parties(tx, projectId),
          visit.hostOrgId,
          cited.map((penalty) => penalty.issuedToOrgId),
        );
        return granted.includes(partyOrgId);
      }),
    resolve: ({ tenantId, projectId, principal }, inspectionId) => {
      // Without the person nothing can be decided, so the record does not exist for them.
      if (principal === undefined) return undefined;
      return database.withScope({ tenantId, projectId }, async (tx) =>
        (await visits.find(tx, projectId, inspectionId)) === null
          ? undefined
          : registerResource(principal, projectId),
      );
    },
  };
}
