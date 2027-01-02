/**
 * The file of a certificate. The company that recorded it adds it while nobody has decided on it;
 * what was verified or rejected stays as it was.
 */
import type { Database } from '../../platform/database/database.js';
import type { AttachableRecordType } from '../attachments/attachable-record-registry.js';
import { PLANT_CERTIFICATE_RECORD_TYPE } from './persistence/schema.js';
import * as repository from './plant.repository.js';

export function plantCertificateAttachments(
  database: Pick<Database, 'withScope'>,
): AttachableRecordType {
  return {
    recordType: PLANT_CERTIFICATE_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'plant_certificate:view',
    parentWritePermission: 'plant_certificate:create',
    takesFiles: ({ tenantId, projectId, partyOrgId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const certificate = await repository.findCertificate(tx, id);
        return (
          certificate?.status === 'pending_verification' && certificate.recordedOrgId === partyOrgId
        );
      }),
    resolve: ({ tenantId, projectId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const certificate = await repository.findCertificate(tx, id);
        if (certificate === undefined) return undefined;
        // A certificate has no trade and no area (`TYPES_WITHOUT_DIMENSIONS`).
        return {
          tenantId,
          projectId,
          ownerOrgId: certificate.recordedOrgId,
          resourceType: PLANT_CERTIFICATE_RECORD_TYPE,
          dimensions: 'none',
        };
      }),
  };
}
