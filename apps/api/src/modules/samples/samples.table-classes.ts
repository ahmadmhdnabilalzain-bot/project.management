import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables material samples own, each with one class (RULINGS §2). */
export const tableClasses: AreaTableClasses = {
  sample_log_entries: 'GRT',
  sample_revision_details: 'GRT',
  sample_usage_locations: 'GRT',
};
