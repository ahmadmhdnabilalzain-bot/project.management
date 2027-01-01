import type { AreaTableClasses } from '../../platform/database/table-class.js';

/**
 * The tables document control owns, each with one class. Each slice adds its tables
 * here (design 02 §2.12).
 */
export const tableClasses: AreaTableClasses = {
  client_decision_files: 'GRT',
  client_decision_links: 'GRT',
  client_decision_options: 'GRT',
  client_decision_settings: 'WSH',
  client_decision_updates: 'GRT',
  client_decisions: 'GRT',
  drawing_revision_sheets: 'GRT',
  drawing_pin_placements: 'GRT',
  drawing_pins: 'WSH',
  drawings: 'WSH',
  drawing_revisions: 'GRT',
  markup_annotations: 'GRT',
  markup_drafts: 'PRV',
  markup_layers: 'GRT',
  review_comment_drafts: 'PRV',
  review_comments: 'GRT',
  subcontractor_contacts: 'PRV',
  rfi_answers: 'GRT',
  rfi_entries: 'GRT',
  rfis: 'GRT',
  submittal_files: 'GRT',
  submittal_point_answers: 'GRT',
  submittal_point_verdict_drafts: 'PRV',
  submittal_point_verdicts: 'GRT',
  submittal_review_steps: 'GRT',
  submittal_revisions: 'GRT',
  submittal_send_files: 'PRV',
  submittal_sends: 'PRV',
  submittals: 'GRT',
};
