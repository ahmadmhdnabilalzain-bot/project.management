/** The closed value lists of handover (`docs/design/handover-and-taking-over.md`). */
export const CLOSEOUT_CATEGORIES = [
  'om_manual',
  'as_built_drawing',
  'test_commissioning_certificate',
  'warranty_guarantee',
  'asset_register',
  'training_record',
  'spare_parts',
  'keys',
  'other',
] as const;
export type CloseoutCategory = (typeof CLOSEOUT_CATEGORIES)[number];

export const CLOSEOUT_STATUSES = [
  'draft',
  'in_review',
  'returned',
  'accepted',
  'reopened',
  'waived',
  'not_applicable',
] as const;
export type CloseoutStatus = (typeof CLOSEOUT_STATUSES)[number];

export const CLOSEOUT_ROUND_OUTCOMES = ['pending', 'accepted', 'returned', 'withdrawn'] as const;
export type CloseoutRoundOutcome = (typeof CLOSEOUT_ROUND_OUTCOMES)[number];

/** What the caller may do to an item now. The screens show these and nothing else. */
export const CLOSEOUT_ACTIONS = [
  'edit',
  'attach',
  'submit',
  'set_not_applicable',
  'restore',
  'request_waiver',
  'request_due_date',
  'reopen',
] as const;
export type CloseoutAction = (typeof CLOSEOUT_ACTIONS)[number];

export const CLOSEOUT_WAIVER_OUTCOMES = ['pending', 'approved', 'rejected', 'withdrawn'] as const;
export type CloseoutWaiverOutcome = (typeof CLOSEOUT_WAIVER_OUTCOMES)[number];

/**
 * What the platform cannot decide and the employer takes on itself, with a reason. `quality_records`
 * stands for hold points and critical snags while the quality module keeps neither.
 */
export const HANDOVER_ATTESTATION_KINDS = [
  'authority_outputs',
  'package_not_required',
  'quality_records',
] as const;
export type HandoverAttestationKind = (typeof HANDOVER_ATTESTATION_KINDS)[number];

/** Product defaults, not legal values (design section 2.3). Basis points of 10000. */
export const HANDOVER_DEFAULTS = {
  weightAuthorityBps: 3000,
  weightPackageBps: 4000,
  weightQualityBps: 3000,
  reviewSlaDays: 7,
} as const;

export const HANDOVER_METER_COMPONENTS = ['authority', 'package', 'quality'] as const;
export type HandoverMeterComponent = (typeof HANDOVER_METER_COMPONENTS)[number];

export const HANDOVER_METER_STATES = ['not_started', 'in_progress', 'ready'] as const;
export type HandoverMeterState = (typeof HANDOVER_METER_STATES)[number];

export const HANDOVER_METER_WARNINGS = [
  'authority_outputs_unverified',
  'authority_outputs_attested',
  'package_empty',
  'package_not_required_declared',
  'package_all_waived',
  'quality_records_unkept',
  'quality_records_attested',
  'quality_not_started',
] as const;
export type HandoverMeterWarning = (typeof HANDOVER_METER_WARNINGS)[number];

/** As many blocking rows as one answer names; `truncated` says there are more. */
export const HANDOVER_BLOCKING_MAX = 500;

/** The taking-over certificate (design section 5.1). `certified` and `withdrawn` are final. */
export const TOC_STATUSES = [
  'draft',
  'requested',
  'under_inspection',
  'recommended',
  'certified',
  'refused',
  'withdrawn',
] as const;
export type TocStatus = (typeof TOC_STATUSES)[number];

export const TOC_ISSUER_KINDS = ['engineer', 'employer'] as const;
export type TocIssuerKind = (typeof TOC_ISSUER_KINDS)[number];

/** A request for a new due date ends the same ways a waiver does. */
export const CLOSEOUT_DUE_REQUEST_OUTCOMES = CLOSEOUT_WAIVER_OUTCOMES;
export type CloseoutDueRequestOutcome = CloseoutWaiverOutcome;
