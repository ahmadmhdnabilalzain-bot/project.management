/**
 * Files of a report section: photos of the day's work. A file is as private as its section, so a
 * company that may not read the report finds none. What counts as evidence is a file the section's
 * own company names (`dsr_evidence`).
 */
import type { Database } from '../../../platform/database/database.js';
import type {
  AttachableRecordType,
  RecordScope,
} from '../../attachments/attachable-record-registry.js';
import { reportDimensions } from './report.access.js';
import { isOpen, isOpenSection } from './report-section.base.js';
import { DSR_SECTION_RECORD_TYPE } from './report-section.service.js';
import type { ReportRepository } from './report.repository.js';

export function reportSectionAttachments(
  database: Pick<Database, 'withScope'>,
  reports: ReportRepository,
): AttachableRecordType {
  /** The section and its report, as far as the company may read them. */
  const read = ({ tenantId, projectId, partyOrgId }: RecordScope, sectionId: string) => {
    // Without a company nothing can be decided, so the record does not exist for this request.
    if (partyOrgId === undefined) return undefined;
    return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
      const reportId = await reports.reportIdOfSection(tx, sectionId);
      if (reportId === undefined) return undefined;
      const found = await reports.find(tx, projectId, { orgId: partyOrgId }, reportId);
      if (found === undefined) return undefined;
      const section = await reports.sectionState(tx, sectionId);
      return section === undefined ? undefined : { ...found, section };
    });
  };
  return {
    recordType: DSR_SECTION_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'dsr:view',
    parentWritePermission: 'dsr:edit',
    // A role's grants reach every company's section, so whose section it is decides here: only
    // that company adds to it, and only while it and the report are still being written.
    takesFiles: async (scope, sectionId) => {
      const found = await read(scope, sectionId);
      return (
        found !== undefined &&
        found.section.ownerOrgId === scope.partyOrgId &&
        isOpenSection(found.section.status) &&
        isOpen(found.report.status)
      );
    },
    resolve: async (scope, sectionId) => {
      const found = await read(scope, sectionId);
      if (found === undefined) return undefined;
      // The files of a section the report goes without stay with their company.
      if (
        found.section.status === 'not_reporting' &&
        found.section.ownerOrgId !== scope.partyOrgId
      ) {
        return undefined;
      }
      return {
        tenantId: scope.tenantId,
        projectId: scope.projectId,
        ownerOrgId: found.section.ownerOrgId,
        resourceType: 'daily_site_report',
        // A role limited to its own records is judged on the file, which is the caller's own when
        // it is added: never on who opened the report.
        ...(scope.principal === undefined ? {} : { createdBy: scope.principal.userId }),
        ...reportDimensions(found.locationPath),
      };
    },
  };
}
