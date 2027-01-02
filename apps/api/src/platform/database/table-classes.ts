import { tableClasses as assistant } from '../../modules/assistant/assistant.table-classes.js';
import { tableClasses as attachments } from '../../modules/attachments/attachments.table-classes.js';
import { tableClasses as attendanceDevices } from '../../modules/attendance-devices/attendance-devices.table-classes.js';
import { tableClasses as attendanceEvents } from '../../modules/attendance-events/attendance-events.table-classes.js';
import { tableClasses as authz } from '../authz/authz.table-classes.js';
import { tableClasses as authorityApprovals } from '../../modules/authority-approvals/authority-approvals.table-classes.js';
import { tableClasses as blockers } from '../../modules/blockers/blockers.table-classes.js';
import { tableClasses as boq } from '../../modules/boq/boq.table-classes.js';
import { tableClasses as calendar } from '../calendar/calendar.table-classes.js';
import { tableClasses as certificates } from '../../modules/certificates/certificates.table-classes.js';
import { tableClasses as chat } from '../../modules/chat/chat.table-classes.js';
import { tableClasses as commercialTerms } from '../../modules/commercial-terms/commercial-terms.table-classes.js';
import { tableClasses as contracts } from '../../modules/contracts/contracts.table-classes.js';
import { tableClasses as subcontracts } from '../../modules/subcontracts/subcontracts.table-classes.js';
import { tableClasses as tenancy } from '../../modules/tenancy/tenancy.table-classes.js';
import { tableClasses as tendering } from '../../modules/tendering/tendering.table-classes.js';
import { tableClasses as documentControl } from '../../modules/document-control/document-control.table-classes.js';
import { tableClasses as documentJobs } from '../documents/jobs/documents-jobs.table-classes.js';
import { tableClasses as forms } from '../../modules/forms/forms.table-classes.js';
import { tableClasses as handover } from '../../modules/handover/handover.table-classes.js';
import { tableClasses as notifications } from '../../modules/platform/notifications/notifications.table-classes.js';
import { tableClasses as signatures } from '../../modules/signatures/signatures.table-classes.js';
import { tableClasses as site } from '../../modules/site/site.table-classes.js';
import { tableClasses as workflow } from '../../modules/platform/workflow/workflow.table-classes.js';
import { tableClasses as progress } from '../../modules/progress/progress.table-classes.js';
import { tableClasses as staffDocuments } from '../../modules/staff-documents/staff-documents.table-classes.js';
import { tableClasses as quality } from '../../modules/quality/quality.table-classes.js';
import { tableClasses as orgChart } from '../../modules/platform/org-chart/org-chart.table-classes.js';
import { tableClasses as responsibility } from '../../modules/platform/responsibility/responsibility.table-classes.js';
import { tableClasses as roster } from '../../modules/roster/roster.table-classes.js';
import { tableClasses as crypto } from '../crypto/crypto.table-classes.js';
import { tableClasses as grants } from '../grants/grants.table-classes.js';
import { tableClasses as numbering } from '../numbering/numbering.table-classes.js';
import { tableClasses as projectStages } from '../project-stages/project-stages.table-classes.js';
import { tableClasses as exportsArea } from '../../modules/exports/exports.table-classes.js';
import { tableClasses as variations } from '../../modules/variations/variations.table-classes.js';
import { tableClasses as paymentClaims } from '../../modules/payment-claims/payment-claims.table-classes.js';
import type { AreaTableClasses, TableClass } from './table-class.js';

export type { AreaTableClasses, TableClass } from './table-class.js';

/** One area's declaration, with the area's name for the error message when two areas clash. */
export interface TableClassArea {
  readonly area: string;
  readonly tableClasses: AreaTableClasses;
}

/**
 * Merges the areas' declarations into one map. A table claimed by two areas is a programming
 * error, so it throws at module load and names both areas: one table has exactly one class and
 * one owner (leader ruling R9).
 */
export function composeTableClasses(
  areas: readonly TableClassArea[],
): Readonly<Record<string, TableClass>> {
  const composed: Record<string, TableClass> = {};
  const owner = new Map<string, string>();
  for (const { area, tableClasses } of areas) {
    for (const [table, tableClass] of Object.entries(tableClasses)) {
      const first = owner.get(table);
      if (first !== undefined) {
        throw new Error(
          `Table "${table}" is classified by both "${first}" and "${area}": one area owns each table.`,
        );
      }
      owner.set(table, area);
      composed[table] = tableClass;
    }
  }
  return composed;
}

/**
 * The areas that own tables, in alphabetical order of area name. A new area adds one import
 * line above (`import { tableClasses as <area> } from '<path>/<area>.table-classes.js'`) and one
 * entry here, both kept sorted, so parallel PRs conflict on at most a line. `table-classes.test.ts`
 * fails when this list is unsorted or misses a `*.table-classes.ts` file on disk.
 */
export const TABLE_CLASS_AREAS: readonly TableClassArea[] = [
  { area: 'assistant', tableClasses: assistant },
  { area: 'attachments', tableClasses: attachments },
  { area: 'attendance-devices', tableClasses: attendanceDevices },
  { area: 'attendance-events', tableClasses: attendanceEvents },
  { area: 'authority-approvals', tableClasses: authorityApprovals },
  { area: 'authz', tableClasses: authz },
  { area: 'blockers', tableClasses: blockers },
  { area: 'boq', tableClasses: boq },
  { area: 'calendar', tableClasses: calendar },
  { area: 'certificates', tableClasses: certificates },
  { area: 'chat', tableClasses: chat },
  { area: 'commercial-terms', tableClasses: commercialTerms },
  { area: 'contracts', tableClasses: contracts },
  { area: 'crypto', tableClasses: crypto },
  { area: 'document-control', tableClasses: documentControl },
  { area: 'document-jobs', tableClasses: documentJobs },
  { area: 'exports', tableClasses: exportsArea },
  { area: 'forms', tableClasses: forms },
  { area: 'grants', tableClasses: grants },
  { area: 'handover', tableClasses: handover },
  { area: 'notifications', tableClasses: notifications },
  { area: 'numbering', tableClasses: numbering },
  { area: 'org-chart', tableClasses: orgChart },
  { area: 'payment-claims', tableClasses: paymentClaims },
  { area: 'progress', tableClasses: progress },
  { area: 'project-stages', tableClasses: projectStages },
  { area: 'quality', tableClasses: quality },
  { area: 'responsibility', tableClasses: responsibility },
  { area: 'roster', tableClasses: roster },
  { area: 'signatures', tableClasses: signatures },
  { area: 'site', tableClasses: site },
  { area: 'staff-documents', tableClasses: staffDocuments },
  { area: 'subcontracts', tableClasses: subcontracts },
  { area: 'tenancy', tableClasses: tenancy },
  { area: 'tendering', tableClasses: tendering },
  { area: 'variations', tableClasses: variations },
  { area: 'workflow', tableClasses: workflow },
];

/**
 * The single table-class registry: the fitness checks read this map and nothing else.
 * Each table is listed once with exactly one class (leader ruling R9: CON-derived rows go in
 * their own `con_*` tables, never mixed into a table of another class). Each area declares its
 * own tables in `<area>.table-classes.ts`. Tables join as their slices land: the
 * `table-unclassified` fitness rule fails for any application table that is neither registered
 * here, nor global (the reviewed RLS allowlist), nor on the shrinking `UNCLASSIFIED_PENDING`
 * list in `test/support/reviewed-table-classes.ts`.
 */
export const TABLE_CLASSES: Readonly<Record<string, TableClass>> =
  composeTableClasses(TABLE_CLASS_AREAS);
