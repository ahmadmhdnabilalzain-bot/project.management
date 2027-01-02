import type { AreaTableClasses } from '../database/table-class.js';

export const tableClasses: AreaTableClasses = {
  /** Append-only release keys of private audit rows (docs/design/audit-private-rows.md). */
  audit_release: 'TEN',
};
