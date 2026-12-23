import type { AreaTableClasses } from '../../platform/database/table-class.js';

/**
 * The tables document control owns, each with one class. Each slice adds its tables
 * here (design 02 §2.12).
 */
export const tableClasses: AreaTableClasses = {
  drawings: 'WSH',
  drawing_revisions: 'GRT',
  markup_annotations: 'GRT',
  markup_drafts: 'PRV',
  markup_layers: 'GRT',
  review_comment_drafts: 'PRV',
  review_comments: 'GRT',
  rfi_answers: 'GRT',
  rfi_entries: 'GRT',
  rfis: 'GRT',
  submittal_files: 'GRT',
  submittal_review_steps: 'GRT',
  submittal_revisions: 'GRT',
  submittals: 'GRT',
};
