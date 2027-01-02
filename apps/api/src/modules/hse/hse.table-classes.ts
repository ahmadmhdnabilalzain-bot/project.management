import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables HSE owns, each with one class (design 04-hse-core §2.8). */
export const tableClasses: AreaTableClasses = {
  incident_authority_notices: 'WSH',
  incident_investigations: 'WSH',
  incident_causes: 'WSH',
  incident_actions: 'WSH',
  incident_cases: 'WSH',
  incident_costs: 'CON',
  incident_class_history: 'WSH',
  incident_medical: 'PRV',
  incident_persons: 'PRV',
  incident_private_access: 'PRV',
  incidents: 'WSH',
  man_hours: 'WSH',
  project_hse_limits: 'WSH',
  ptw_checks: 'WSH',
  ptw_conflict_acks: 'WSH',
  ptw_permits: 'WSH',
  ptw_readings: 'WSH',
  ptw_renewals: 'WSH',
  ptw_status_history: 'WSH',
  ptw_team_members: 'PRV',
};
