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

export const CLOSEOUT_ROUND_OUTCOMES = ['pending', 'accepted', 'returned'] as const;
export type CloseoutRoundOutcome = (typeof CLOSEOUT_ROUND_OUTCOMES)[number];

/** What the caller may do to an item now. The screens show these and nothing else. */
export const CLOSEOUT_ACTIONS = [
  'edit',
  'attach',
  'submit',
  'set_not_applicable',
  'restore',
] as const;
export type CloseoutAction = (typeof CLOSEOUT_ACTIONS)[number];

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
