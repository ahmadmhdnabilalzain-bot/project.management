import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** Both are WSH: quantities and status are site status, and neither holds money (design §2.3). */
export const tableClasses: AreaTableClasses = {
  deliveries: 'WSH',
  delivery_lines: 'WSH',
};
