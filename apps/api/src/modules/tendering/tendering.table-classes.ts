import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** Tender records are read by the participants on the tender only (design `tender.md` 4.2). */
export const tableClasses: AreaTableClasses = {
  tenders: 'TND',
  tender_party: 'TND',
  tender_criteria: 'TND',
  tender_boq_items: 'TND',
  tender_invitations: 'TND',
  tender_draft_items: 'TND',
  tender_issues: 'TND',
  tender_issue_items: 'TND',
  bids: 'TND',
  bid_envelopes: 'TND',
  tender_openings: 'TND',
  tender_opening_confirmations: 'TND',
};
