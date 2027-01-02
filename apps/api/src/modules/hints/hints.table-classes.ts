import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables the AI hints own, each with one class. */
export const tableClasses: AreaTableClasses = {
  ai_hint_check_states: 'TEN',
  ai_hint_check_verdicts: 'TEN',
  ai_hint_clause_refs: 'GRT',
  ai_hint_feedback: 'GRT',
  ai_hint_rate_windows: 'TEN',
  ai_hint_runs: 'GRT',
  ai_hints: 'GRT',
};
