import type { AreaTableClasses } from '../../platform/database/table-class.js';

/**
 * The programme is site status: project-scoped (WSH), with no amount (design PG-7). An imported
 * file does hold costs, so its record is private to the company that uploaded it (PRV).
 */
export const tableClasses: AreaTableClasses = {
  programme: 'WSH',
  programme_commitment: 'WSH',
  programme_activity: 'WSH',
  programme_import: 'PRV',
  programme_link: 'WSH',
  programme_version: 'WSH',
  programme_version_activity: 'WSH',
};
