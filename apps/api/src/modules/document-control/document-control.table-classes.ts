import type { AreaTableClasses } from '../../platform/database/table-class.js';

/**
 * The tables document control owns, each with one class. Design 02 §2.12 gives each its class.
 */
export const tableClasses: AreaTableClasses = {
  drawings: 'WSH',
  drawing_revisions: 'GRT',
};
