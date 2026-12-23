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
  drawing_revisions: 'GRT',
  markup_annotations: 'GRT',
  markup_drafts: 'PRV',
  markup_layers: 'GRT',
  review_comment_drafts: 'PRV',
  review_comments: 'GRT',
  submittal_files: 'GRT',
  submittal_review_steps: 'GRT',
  submittal_revisions: 'GRT',
  submittals: 'GRT',
};
