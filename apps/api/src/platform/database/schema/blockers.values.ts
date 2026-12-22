/**
 * The closed value lists of the blocker tables. They repeat `@pm/contracts`
 * (`blockers/constants.ts`) because drizzle-kit loads the schema without a built contracts
 * package. `blocker.rules.test.ts` fails if they drift.
 */
export const BLOCKER_REASON_VALUES = [
  'preceding_work',
  'information_missing',
  'approval_pending',
  'inspection_pending',
  'permit_or_noc',
  'material',
  'manpower_or_equipment',
  'third_party',
  'safety_hold',
  'other',
] as const;
export const BLOCKER_IMPACT_VALUES = ['low', 'medium', 'high', 'stopped'] as const;
export const BLOCKER_STATUS_VALUES = ['open', 'resolved', 'closed', 'cancelled'] as const;
export const BLOCKER_SOURCE_KIND_VALUES = [
  'daily_log',
  'meeting',
  'inspection',
  'document_hold',
  'dashboard',
  'manual',
] as const;
export const BLOCKER_SOURCE_TYPE_VALUES = [
  'dsr_section',
  'inspection_request',
  'permit',
  'hold_point',
  'snag',
  'submittal',
  'rfi',
  'drawing_revision',
  'minutes_item',
  'meeting_action',
] as const;
/** `neutral` is left out on purpose: a blocker always has a blocking organisation. */
export const BLOCKER_CAUSE_VALUES = [
  'owner',
  'consultant',
  'main_contractor',
  'mep_contractor',
  'subcontractor',
  'supplier',
  'authority',
  'unknown',
] as const;
export const BLOCKER_UPDATE_KINDS = [
  'raised',
  'acknowledged',
  'redated',
  'reassigned',
  'note',
  'escalated',
  'resolved',
  'closed',
  'reopened',
  'cancelled',
] as const;
