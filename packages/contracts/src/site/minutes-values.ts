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

/** What the chair company answered to a comment; `open` until it did. */
export const MINUTES_COMMENT_STATUSES = ['open', 'accepted', 'rejected'] as const;
export const MINUTES_COMMENT_LANGUAGES = ['en', 'ar'] as const;
/** How long a company may comment, counted from the issue (design 03 §3.6). */
export const MINUTES_COMMENT_WINDOW_WORKING_DAYS = 3;

export const MINUTES_STATUSES = ['issued_for_comment', 'approved'] as const;

export const MEETING_ACTION_STATUSES = ['open', 'reported_done', 'accepted', 'sent_back'] as const;
export type MeetingActionStatus = (typeof MEETING_ACTION_STATUSES)[number];

export const MEETING_ACTION_EVENT_KINDS = [
  'reported_done',
  'accepted',
  'sent_back',
  'flagged',
] as const;
export type MeetingActionEventKind = (typeof MEETING_ACTION_EVENT_KINDS)[number];

/** What a person may do with the minutes of one meeting now; the server decides. */
export const MINUTES_COMMANDS = ['startDraft', 'editDraft', 'issue'] as const;
export type MinutesCommand = (typeof MINUTES_COMMANDS)[number];

/** The steps of an action a person may take now; the server decides. */
export const MEETING_ACTION_COMMANDS = ['reportDone', 'accept', 'sendBack', 'flag'] as const;
export type MeetingActionCommand = (typeof MEETING_ACTION_COMMANDS)[number];

/** Why a company that was to have a copy of issued minutes has none. */
export const NO_COPY_REASONS = ['suspended', 'left', 'not_joined'] as const;
export type NoCopyReason = (typeof NO_COPY_REASONS)[number];

export const MAX_MINUTE_ITEMS = 100;
