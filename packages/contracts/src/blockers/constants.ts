/**
 * Closed value sets of the cross-party blocker register (design `docs/design/blocker-register.md`
 * sections 2.2 to 2.2b). The database CHECKs repeat them in
 * `apps/api/src/platform/database/schema/blockers.ts`, and a test there fails if the two drift.
 */
import type { PartyType } from '../tenancy/party-catalogue.js';

export const BLOCKER_REASON_CATEGORIES = [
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

export const BLOCKER_IMPACT_LEVELS = ['low', 'medium', 'high', 'stopped'] as const;

export const BLOCKER_STATUSES = ['open', 'resolved', 'closed', 'cancelled'] as const;

export const BLOCKER_SOURCE_KINDS = [
  'daily_log',
  'meeting',
  'inspection',
  'document_hold',
  'dashboard',
  'manual',
] as const;

/** The rows of a blocker's history. The database CHECK repeats them. */
export const BLOCKER_HISTORY_KINDS = [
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

/** The life cycle steps of a raised blocker, each its own route. */
export const BLOCKER_STEPS = [
  'acknowledge',
  'resolve',
  'confirm',
  'reopen',
  'escalate',
  'redate',
  'cancel',
  'reassign',
] as const;
export type BlockerStep = (typeof BLOCKER_STEPS)[number];

/** What a caller may be offered on a blocker: a life cycle step, or changing what it says. */
export const BLOCKER_ACTIONS = [...BLOCKER_STEPS, 'edit'] as const;
export type BlockerAction = (typeof BLOCKER_ACTIONS)[number];

/**
 * The record types a blocker may point at, each with the table class of the subject (section 2.2b).
 * No contract-class (CON) type is ever listed (leader ruling R7). A GRT subject needs
 * `grt_blockers`, which is not built yet, so no GRT source can be verified today.
 */
export const BLOCKER_SOURCE_TYPES = {
  dsr_section: 'WSH',
  inspection_request: 'WSH',
  permit: 'WSH',
  hold_point: 'WSH',
  snag: 'WSH',
  submittal: 'GRT',
  rfi: 'GRT',
  drawing_revision: 'GRT',
  minutes_item: 'GRT',
  meeting_action: 'GRT',
} as const;
export type BlockerSourceType = keyof typeof BLOCKER_SOURCE_TYPES;

export const BLOCKER_CAUSE_CLASSES = [
  'owner',
  'consultant',
  'main_contractor',
  'mep_contractor',
  'subcontractor',
  'supplier',
  'authority',
  'neutral',
  'unknown',
] as const;
export type BlockerCauseClass = (typeof BLOCKER_CAUSE_CLASSES)[number];

/**
 * Cause class of a blocker by the blocking participant's party type (section 2.2a). `neutral` is
 * never a blocker's class. There is no MEP contractor party type yet, so `mep_contractor` is only
 * reachable by a later correction.
 */
export const BLOCKER_CAUSE_BY_PARTY_TYPE: Readonly<
  Record<PartyType, Exclude<BlockerCauseClass, 'neutral'>>
> = {
  developer: 'owner',
  pmc: 'owner',
  cost_consultant: 'owner',
  lead_consultant: 'consultant',
  mep_consultant: 'consultant',
  design_subconsultant: 'consultant',
  supervision_consultant: 'consultant',
  main_contractor: 'main_contractor',
  enabling_contractor: 'main_contractor',
  nominated_subcontractor: 'subcontractor',
  domestic_subcontractor: 'subcontractor',
  supplier: 'supplier',
  manpower_agency: 'supplier',
  testing_lab: 'unknown',
  tpi_agency: 'unknown',
  commissioning_agent: 'unknown',
  hotel_operator: 'unknown',
  insurer_broker: 'unknown',
  bonding_bank: 'unknown',
  authority: 'authority',
  master_developer: 'unknown',
  fm_operator: 'unknown',
};

/** Parties that see every blocker of a project (section 3): the client and consultant side. */
export const BLOCKER_OVERSIGHT_PARTY_TYPES: readonly PartyType[] = [
  'developer',
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'mep_consultant',
  'supervision_consultant',
  'main_contractor',
];
