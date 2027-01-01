/**
 * The closed lists of the client decisions log (design `client-decisions-and-owner-brief.md` §2).
 * One source for the schema's CHECK constraints, the request schemas and the screens.
 */
export const DECISION_CATEGORIES = [
  'finish_selection',
  'design_choice',
  'scope_choice',
  'information_needed',
  'other',
] as const;
export type DecisionCategory = (typeof DECISION_CATEGORIES)[number];

export const DECISION_RESPONSE_KINDS = ['choice', 'answer'] as const;
export type DecisionResponseKind = (typeof DECISION_RESPONSE_KINDS)[number];

/** Where a decision started. Variations, deviations and claims are never a source (R-CD-1). */
export const DECISION_SOURCE_KINDS = ['rfi', 'submittal', 'meeting_item', 'manual'] as const;
export type DecisionSourceKind = (typeof DECISION_SOURCE_KINDS)[number];

export const DECISION_DUE_BASES = ['programme_derived', 'manual'] as const;
export type DecisionDueBasis = (typeof DECISION_DUE_BASES)[number];

export const DECISION_DUE_REASONS = [
  'no_programme_link',
  'agreed_in_meeting',
  'authority_deadline',
  'contract_deadline',
  'other',
] as const;
export type DecisionDueReason = (typeof DECISION_DUE_REASONS)[number];

export const DECISION_EFFECT_AREAS = [
  'programme',
  'cost',
  'quality',
  'safety',
  'authority',
] as const;
export type DecisionEffectArea = (typeof DECISION_EFFECT_AREAS)[number];

export const DECISION_STATES = ['draft', 'open', 'returned', 'decided', 'withdrawn'] as const;
export type DecisionState = (typeof DECISION_STATES)[number];

/** No CON record type is ever on this list (R7). */
export const DECISION_LINK_KINDS = [
  'rfi',
  'submittal',
  'meeting_item',
  'drawing_revision',
  'variation',
  'deviation',
] as const;
export type DecisionLinkKind = (typeof DECISION_LINK_KINDS)[number];

export const DECISION_LINK_RELATIONS = [
  'raised_from',
  'related',
  'answers',
  'resulted_in',
] as const;
export type DecisionLinkRelation = (typeof DECISION_LINK_RELATIONS)[number];

export const DECISION_UPDATE_KINDS = [
  'created',
  'submitted',
  'resubmitted',
  'redated',
  'baseline_revised',
  'clarification_requested',
  'replied',
  'returned',
  'decided',
  'withdrawn',
  'superseded',
  'overdue',
  'blocker_raised',
  'unassignable',
] as const;
export type DecisionUpdateKind = (typeof DECISION_UPDATE_KINDS)[number];

export const DECISION_FILE_ROLES = [
  'option_image',
  'option_datasheet',
  'decision_support',
  'decision_record',
] as const;
export type DecisionFileRole = (typeof DECISION_FILE_ROLES)[number];

export const MAX_DECISION_OPTIONS = 10;
export const MAX_DECISION_TEXT_LENGTH = 4000;
export const MAX_DECISION_LEAD_TIME_DAYS = 365;
export const MAX_SLIP_DAYS_PER_DAY_LATE = 5;
export const DEFAULT_DECISION_LIST_LIMIT = 50;
export const MAX_DECISION_LIST_LIMIT = 100;

/** The project defaults of §2.5, used until a project sets its own (product defaults, unverified). */
export const DECISION_SETTING_DEFAULTS = {
  defaultLeadTimeWorkingDays: 10,
  minResponseWorkingDays: 2,
  signatureRequired: false,
  reminderOffsetsWorkingDays: [5, 2, 0],
} as const;
