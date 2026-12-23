/**
 * Files of a report section: photos of the day's work. A file is as private as its section, so a
 * company that may not read the report finds none. What counts as evidence is a file the section's
 * own company names (`dsr_evidence`).
 */
import type { Database } from '../../../platform/database/database.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { DSR_SECTION_RECORD_TYPE } from './report-section.service.js';
import type { ReportRepository } from './report.repository.js';

export function reportSectionAttachments(
  database: Pick<Database, 'withScope'>,
  reports: ReportRepository,
): AttachableRecordType {
  return {
    recordType: DSR_SECTION_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'dsr:view',
    parentWritePermission: 'dsr:edit',
    resolve: ({ tenantId, projectId, partyOrgId }, sectionId) => {
      // Without a company nothing can be decided, so the record does not exist for this request.
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const reportId = await reports.reportIdOfSection(tx, sectionId);
        if (reportId === undefined) return undefined;
        const visibility = { orgId: partyOrgId };
        const found = await reports.find(tx, projectId, visibility, reportId);
        if (found === undefined) return undefined;
        const ownerOrgId = await reports.sectionOwner(tx, sectionId);
        if (ownerOrgId === undefined) return undefined;
        return {
          tenantId,
          projectId,
          ownerOrgId,
          resourceType: 'daily_site_report',
          ...(found.locationPath === null
            ? { dimensions: 'none' as const }
            : { locationPath: found.locationPath }),
        };
      });
    },
  };
}
