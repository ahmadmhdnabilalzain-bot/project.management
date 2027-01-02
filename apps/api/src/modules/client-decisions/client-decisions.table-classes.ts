import type { TableClass } from '../../platform/database/table-classes.js';

/** `client_decision_settings` is per project and company-blind; the rest is held by grant. */
export const tableClasses = {
  client_decision_files: 'GRT',
  client_decision_links: 'GRT',
  client_decision_options: 'GRT',
  client_decision_reminders: 'GRT',
  client_decision_settings: 'WSH',
  client_decision_updates: 'GRT',
  client_decisions: 'GRT',
} as const satisfies Readonly<Record<string, TableClass>>;
