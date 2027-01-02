import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables this module owns, each with exactly one class (leader ruling R9). */
export const tableClasses: AreaTableClasses = {
  tbt_topics: 'TEN',
  tbt_sessions: 'WSH',
  tbt_attendance: 'GRT',
  induction_sessions: 'WSH',
  induction_results: 'GRT',
  person_induction_state: 'GRT',
  observations: 'WSH',
  observation_reporters: 'GRT',
};
