import type { AreaTableClasses } from '../database/table-class.js';

/** The tables this area owns, each with exactly one class. Composed in `platform/database/table-classes.ts`. */
export const tableClasses: AreaTableClasses = {
  person_data_key: 'TEN',
  key_canary: 'TEN',
};
