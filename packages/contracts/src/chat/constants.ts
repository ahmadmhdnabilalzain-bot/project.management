/** ADR-0020 D2 and D10: product defaults. */
export const CHAT_BODY_MAX = 4_000;
export const CHAT_EDIT_WINDOW_MINUTES = 15;
export const CHAT_UNREAD_CAP = 99;
export const CHAT_PAGE_MAX = 100;
export const CHAT_PAGE_DEFAULT = 50;

/** Most people named when a channel is opened; more are added one by one. */
export const CHAT_CHANNEL_FOUNDERS_MAX = 100;
export const CHAT_CHANNEL_TITLE_MAX = 120;
export const CHAT_MEMBER_ROLES = ['member', 'admin'] as const;
export const CHAT_LIST_MAX = 200;
export const CHAT_LIST_DEFAULT = 50;

export const CHAT_KINDS = ['dm', 'channel'] as const;

/** Characters that reorder the text around them, refused in a message (ADR-0020 D11). */
export const CHAT_FORBIDDEN_CHARACTERS = /[\u202A-\u202E]/u;

/** The records that have threads (ADR-0020 D3a); a module registers each with chat. */
export const CHAT_RECORD_TYPES = ['blocker'] as const;
/** `internal` is one company's own thread on the record. */
export const CHAT_THREAD_SCOPES = ['shared', 'internal'] as const;
