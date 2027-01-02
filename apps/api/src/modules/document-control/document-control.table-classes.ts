import type { AreaTableClasses } from '../../platform/database/table-class.js';

/**
 * The tables document control owns, each with one class. Each slice adds its tables
 * here (design 02 §2.12).
 */
export const tableClasses: AreaTableClasses = {
  drawing_revision_sheets: 'GRT',
  drawing_pin_placements: 'GRT',
  drawing_pins: 'WSH',
  drawings: 'WSH',
  drawing_note_drafts: 'PRV',
  drawing_notes: 'GRT',
  drawing_revisions: 'GRT',
  markup_annotations: 'GRT',
  markup_drafts: 'PRV',
  markup_layers: 'GRT',
  review_comment_drafts: 'PRV',
  review_comments: 'GRT',
  subcontractor_contacts: 'PRV',
  precheck_settings: 'TEN',
  baseline_set_items: 'WSH',
  baseline_sets: 'WSH',
  review_routing_rules: 'WSH',
  rfi_answers: 'GRT',
  rfi_entries: 'GRT',
  rfis: 'GRT',
  spec_sections: 'WSH',
  submittal_files: 'GRT',
  submittal_point_answers: 'GRT',
  submittal_precheck_results: 'GRT',
  submittal_point_verdict_drafts: 'PRV',
  submittal_point_verdicts: 'GRT',
  submittal_review_steps: 'GRT',
  submittal_revisions: 'GRT',
  submittal_send_files: 'PRV',
  submittal_sends: 'PRV',
  submittals: 'GRT',
  distribution_list_members: 'PRV',
  distribution_lists: 'PRV',
  transmittal_items: 'GRT',
  transmittal_recipients: 'GRT',
  transmittals: 'GRT',
};
