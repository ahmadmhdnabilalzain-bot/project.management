import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables of the handover package (`docs/design/handover-and-taking-over.md` section 2.2). */
export const tableClasses: AreaTableClasses = {
  closeout_due_request: 'WSH',
  closeout_item: 'WSH',
  closeout_item_due_change: 'WSH',
  closeout_item_reopening: 'WSH',
  closeout_item_round: 'WSH',
  closeout_item_round_file: 'WSH',
  closeout_waiver: 'WSH',
  handover_attestation: 'WSH',
  handover_package_issue_items: 'WSH',
  handover_package_issues: 'WSH',
  handover_settings: 'WSH',
};
