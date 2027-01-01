import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables the site area owns: all are shared by everyone on the project (RULINGS section 2). */
export const tableClasses: AreaTableClasses = {
  agenda_items: 'GRT',
  daily_site_reports: 'WSH',
  dsr_amendments: 'WSH',
  dsr_evidence: 'WSH',
  dsr_manpower_lines: 'WSH',
  dsr_sections: 'WSH',
  dsr_weather_summaries: 'WSH',
  dsr_work_lines: 'WSH',
  meeting_agenda_drafts: 'PRV',
  meeting_attendees: 'GRT',
  meeting_series: 'GRT',
  meeting_series_invitees: 'GRT',
  meetings: 'GRT',
  site_project_settings: 'WSH',
  site_weather_entries: 'WSH',
  weather_observations: 'WSH',
};
