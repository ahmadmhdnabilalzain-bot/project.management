import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables the site area owns: all are shared by everyone on the project (RULINGS section 2). */
export const tableClasses: AreaTableClasses = {
  agenda_items: 'GRT',
  meeting_agenda_drafts: 'PRV',
  meeting_action_events: 'GRT',
  meeting_actions: 'GRT',
  meeting_attendees: 'GRT',
  meeting_minute_attendees: 'GRT',
  meeting_minute_comments: 'GRT',
  meeting_minute_drafts: 'PRV',
  meeting_minute_items: 'GRT',
  meeting_minute_no_copies: 'GRT',
  meeting_minutes: 'GRT',
  meeting_series: 'GRT',
  meeting_series_invitees: 'GRT',
  meetings: 'GRT',
  site_project_settings: 'WSH',
  site_weather_entries: 'WSH',
  weather_observations: 'WSH',
};
