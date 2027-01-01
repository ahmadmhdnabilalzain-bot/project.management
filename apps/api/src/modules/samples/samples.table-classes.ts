import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables material samples own, each with one class (RULINGS §2). */
export const tableClasses: AreaTableClasses = {
  approved_sample_areas: 'WSH',
  approved_sample_versions: 'WSH',
  approved_samples: 'WSH',
  sample_custody_events: 'WSH',
  sample_log_entries: 'GRT',
  sample_revision_details: 'GRT',
  sample_usage_locations: 'GRT',
};
