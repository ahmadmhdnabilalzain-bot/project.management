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
  handover_settings: 'WSH',
  toc: 'WSH',
  toc_outstanding_item: 'WSH',
  toc_signing_record: 'GRT',
};
