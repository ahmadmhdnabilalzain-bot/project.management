import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables the site area owns: both are shared by everyone on the project (RULINGS section 2). */
export const tableClasses: AreaTableClasses = {
  site_project_settings: 'WSH',
  weather_observations: 'WSH',
};
