import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The AI features' tables (design `docs/design/project-assistant.md` §2.2 and §2.3). */
export const tableClasses: AreaTableClasses = {
  ai_budget_periods: 'TEN',
  ai_budget_reservations: 'TEN',
  ai_feature_settings: 'TEN',
  ai_project_feature_settings: 'WSH',
  assistant_conversations: 'PRV',
  assistant_turns: 'PRV',
};
