import type { AreaTableClasses } from '../../../platform/database/table-class.js';

/** The tables the approval engine owns: one family per record class (ADR-0014, ruling R9). */
export const tableClasses: AreaTableClasses = {
  workflow_template_version: 'TEN',
  workflow_instance: 'WSH',
  workflow_step: 'WSH',
  workflow_decision: 'WSH',
  workflow_timer: 'WSH',
  grt_workflow_instance: 'GRT',
  grt_workflow_step: 'GRT',
  grt_workflow_decision: 'GRT',
  con_workflow_instance: 'CON',
  con_workflow_step: 'CON',
  con_workflow_decision: 'CON',
  work_item: 'PRV',
  con_work_item: 'CON',
  // Provisional membership tables the class policies read; the party catalogue slice owns them.
  record_party_grant: 'WSH',
  contract_party: 'WSH',
};
