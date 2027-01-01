import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables the AI features share (design `docs/design/project-assistant.md` §2.2). */
export const tableClasses: AreaTableClasses = {
  ai_budget_periods: 'TEN',
  ai_budget_reservations: 'TEN',
  ai_feature_settings: 'TEN',
  ai_project_feature_settings: 'WSH',
};
