export const MINUTE_ITEM_KINDS = ['note', 'decision', 'action'] as const;
export type MinuteItemKind = (typeof MINUTE_ITEM_KINDS)[number];

/** `restricted`: only the company that issues and the companies the item is tagged to. */
export const MINUTE_VISIBILITIES = ['attendees_and_tagged', 'restricted'] as const;
export type MinuteVisibility = (typeof MINUTE_VISIBILITIES)[number];

export const DECIDING_PARTY_CLASSES = [
  'developer',
  'consultant',
  'contractor',
  'authority',
] as const;

export const MINUTES_STATUSES = ['issued_for_comment'] as const;

export const MEETING_ACTION_STATUSES = [
  'open',
  'reported_done',
  'accepted',
  'sent_back',
  'cancelled',
] as const;
export type MeetingActionStatus = (typeof MEETING_ACTION_STATUSES)[number];

export const MEETING_ACTION_EVENT_KINDS = [
  'reported_done',
  'accepted',
  'sent_back',
  'flagged',
  /** The issued minutes changed what was assigned in the running meeting. */
  'changed',
  /** The line was taken out of the minutes, or given to another company. */
  'cancelled',
] as const;
export type MeetingActionEventKind = (typeof MEETING_ACTION_EVENT_KINDS)[number];

/** What the minutes may change on an action that is already live. */
export const MEETING_ACTION_CHANGE_FIELDS = [
  'textEn',
  'textAr',
  'dueOn',
  'checkOn',
  'person',
  'checker',
] as const;
export type MeetingActionChangeField = (typeof MEETING_ACTION_CHANGE_FIELDS)[number];

/** What the checker found (design `specified-against-submitted.md` 5.2). */
export const ACTION_CHECK_RESULTS = ['done', 'not_done', 'partly'] as const;
export type ActionCheckResult = (typeof ACTION_CHECK_RESULTS)[number];

/** What a person may do with the minutes of one meeting now; the server decides. */
export const MINUTES_COMMANDS = ['startDraft', 'editDraft', 'issue', 'assignNow'] as const;
export type MinutesCommand = (typeof MINUTES_COMMANDS)[number];

/** The steps of an action a person may take now; the server decides. */
export const MEETING_ACTION_COMMANDS = [
  'reportDone',
  'accept',
  'sendBack',
  'flag',
  'check',
] as const;
export type MeetingActionCommand = (typeof MEETING_ACTION_COMMANDS)[number];

/** Why a company that was to have a copy of issued minutes has none. */
export const NO_COPY_REASONS = ['suspended', 'left', 'not_joined'] as const;
export type NoCopyReason = (typeof NO_COPY_REASONS)[number];

export const MAX_MINUTE_ITEMS = 100;
