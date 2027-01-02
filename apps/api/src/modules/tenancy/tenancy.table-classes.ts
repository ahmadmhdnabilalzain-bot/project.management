import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** What the tenancy module owns beyond the core tables. */
export const tableClasses: AreaTableClasses = {
  second_factor_reset: 'TEN',
};
