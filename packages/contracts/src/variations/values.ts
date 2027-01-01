/** The closed sets of the variation register. The database CHECK constraints are built from these. */

export const VARIATION_ORIGINS = [
  'contractor_request',
  'engineer_instruction',
  'proposal_request',
  'owner_request',
] as const;
export type VariationOrigin = (typeof VARIATION_ORIGINS)[number];

/** The three `change_after_*` causes name a change that follows a delay, not the delay itself. */
export const VARIATION_CAUSES = [
  'scope_change',
  'design_change',
  'site_condition',
  'change_after_weather_delay',
  'change_after_authority_delay',
  'change_after_employer_delay',
  'statutory_change',
  'deviation_ratified',
  'other',
] as const;
export type VariationCause = (typeof VARIATION_CAUSES)[number];

export const VARIATION_STATUSES = [
  'draft',
  'notified',
  'proposal_submitted',
  'under_assessment',
  'awaiting_owner',
  'approved',
  'rejected',
  'returned',
  'withdrawn',
] as const;
export type VariationStatus = (typeof VARIATION_STATUSES)[number];

export const EARLY_WARNING_RECIPIENTS = ['employer', 'engineer', 'both'] as const;
export type EarlyWarningRecipient = (typeof EARLY_WARNING_RECIPIENTS)[number];

export const VALUATION_BASES = [
  'lump_sum',
  'measured_rates',
  'daywork',
  'provisional_sum',
  'omission',
] as const;
export type ValuationBasis = (typeof VALUATION_BASES)[number];

/** What the caller may do with a variation as it stands. The web draws its buttons from this. */
export const VARIATION_ACTIONS = [
  'edit',
  'serve_early_warning',
  'submit',
  'recall',
  'withdraw',
] as const;
export type VariationAction = (typeof VARIATION_ACTIONS)[number];
