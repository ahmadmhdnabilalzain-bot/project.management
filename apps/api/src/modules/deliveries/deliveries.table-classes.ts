import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** All WSH: quantities and status are site status, and none holds money (design §2.3). */
export const tableClasses: AreaTableClasses = {
  deliveries: 'WSH',
  delivery_lines: 'WSH',
  site_stock_balances: 'WSH',
  site_stock_ledger: 'WSH',
};
