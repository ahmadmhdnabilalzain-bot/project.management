/** Closed lists of the meetings tables and requests (design 03 sections 2.5 and 2.6). */
export const MEETING_SERIES_TYPES = [
  'weekly_progress',
  'technical_coordination',
  'hse',
  'client_developer',
  'custom',
] as const;
export const MEETING_SERIES_STATUSES = ['active', 'ended'] as const;
export const MEETING_STATUSES = [
  'scheduled',
  'agenda_issued',
  'in_progress',
  'held',
  'cancelled',
] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];
/** What a screen may offer on one meeting. The server says which; the command still checks. */
export const MEETING_ACTIONS = [
  'addAgendaItem',
  'issueAgenda',
  'open',
  'recordAttendance',
  'close',
  'reschedule',
  'cancel',
  'endSeries',
] as const;
export type MeetingAction = (typeof MEETING_ACTIONS)[number];
export const ATTENDANCE_VALUES = [
  'present',
  'absent_apologies',
  'absent',
  'partial',
  'remote',
] as const;
/** Becomes part of the number series `MOM<code>`, which holds at most ten characters. */
export const SERIES_CODE_PATTERN = '^[A-Z][A-Z0-9]{0,6}$';
export const MAX_MEETING_TITLE_LENGTH = 200;
export const MAX_MEETING_TEXT_LENGTH = 500;
