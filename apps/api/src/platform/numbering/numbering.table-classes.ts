import type { AreaTableClasses } from '../database/table-class.js';

/** The tables this area owns, each with exactly one class. Composed in `platform/database/table-classes.ts`. */
export const tableClasses: AreaTableClasses = {
  contract_number_counter: 'CON',
  record_number_counter: 'WSH',
  record_numbering_scheme: 'WSH',
  record_number_issue: 'WSH',
};
