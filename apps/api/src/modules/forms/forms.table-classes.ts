import type { AreaTableClasses } from '../../platform/database/table-class.js';

/**
 * The tables of the forms builder, each with one class (design forms-builder §2.2).
 * Definitions, drafts, versions and counters are tenant configuration. A project override is a
 * `form_version` row with a `project_id`: any project of the host tenant can read it by SQL,
 * and the policy service alone limits it by project and party (registry exception, FR-11).
 */
export const tableClasses: AreaTableClasses = {
  form_definition: 'TEN',
  form_version_draft: 'TEN',
  form_version: 'TEN',
  form_version_counter: 'TEN',
  // Filled-in forms are the filling company's own records.
  form_submissions: 'GRT',
  form_submission_revisions: 'GRT',
};
