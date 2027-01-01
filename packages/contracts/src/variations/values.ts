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

/** Where a departure from the specification was found (design variations §4.1). */
export const DEVIATION_SOURCE_KINDS = [
  'submittal_review',
  'substitution_request',
  'value_engineering',
  'technical_query',
  'sample_mismatch',
  'unapproved_site',
] as const;
export type DeviationSourceKind = (typeof DEVIATION_SOURCE_KINDS)[number];

export const DEVIATION_CATEGORIES = [
  'material_substitution',
  'dimension_or_tolerance',
  'method',
  'performance',
  'finish_or_appearance',
  'quality_grade',
  'other',
] as const;
export type DeviationCategory = (typeof DEVIATION_CATEGORIES)[number];

export const DEVIATION_SEVERITIES = ['minor', 'major', 'critical'] as const;
export type DeviationSeverity = (typeof DEVIATION_SEVERITIES)[number];

/** The kinds a person raises. The others come from the module that found them. */
export const RAISABLE_DEVIATION_KINDS = [
  'substitution_request',
  'value_engineering',
  'technical_query',
  'sample_mismatch',
] as const;
export type RaisableDeviationKind = (typeof RAISABLE_DEVIATION_KINDS)[number];

export const DEVIATION_ACTIONS = ['edit', 'withdraw', 'supersede', 'start_assessment'] as const;
export type DeviationRegisterAction = (typeof DEVIATION_ACTIONS)[number];

export const DEVIATION_STATUSES = [
  'raised',
  'under_assessment',
  'awaiting_owner',
  'accepted',
  'rejected',
  'ratified_as_variation',
  'closed',
  'withdrawn',
  'superseded',
] as const;
export type DeviationStatus = (typeof DEVIATION_STATUSES)[number];
