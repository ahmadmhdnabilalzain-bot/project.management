import type { AreaTableClasses } from '../database/table-class.js';

/** The tables this area owns, each with exactly one class. Composed in `platform/database/table-classes.ts`. */
export const tableClasses: AreaTableClasses = {
  calendar: 'WSH',
  tenant_calendar: 'TEN',
  tenant_calendar_holiday: 'TEN',
};
