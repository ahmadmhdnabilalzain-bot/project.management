import type { AreaTableClasses } from '../../platform/database/table-class.js';

/**
 * The tables quality owns, each with one class (design 04 §2.2: WSH for the inspection, NCR and
 * snag tables, CON for `ncr_costs`). Empty on purpose: the table-class fitness rule
 * `class-registry-table-missing` fails for a registered table that does not exist, so each table
 * is added here in the migration PR of the slice that creates it (S2 onward), not before.
 */
export const tableClasses: AreaTableClasses = {};
