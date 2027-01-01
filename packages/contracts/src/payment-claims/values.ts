/** The stages of a payment claim (spec 05 section 5.0). `overdue` is derived, never stored. */
export const PAYMENT_CLAIM_STAGES = [
  'draft',
  'submitted',
  'under_review',
  'certified',
  'client_query',
  'client_approved',
  'returned',
  'paid',
] as const;
export type PaymentClaimStage = (typeof PAYMENT_CLAIM_STAGES)[number];

/** What somebody does to a claim. `correct` takes the last step back. */
export const PAYMENT_CLAIM_ACTIONS = [
  'submit',
  'accept',
  'return',
  'certify',
  'approve',
  'query',
  'answer',
  'revise',
  'record_payment',
  'correct',
] as const;
export type PaymentClaimAction = (typeof PAYMENT_CLAIM_ACTIONS)[number];

/** A step row is one of these, or the recording and changing of the claim itself. */
export const PAYMENT_CLAIM_STEP_KINDS = [...PAYMENT_CLAIM_ACTIONS, 'create', 'change_due'] as const;
export type PaymentClaimStepKind = (typeof PAYMENT_CLAIM_STEP_KINDS)[number];

/** Whose turn it is, by place on the contract. */
export const PAYMENT_CLAIM_HOLDERS = ['contractor', 'engineer', 'employer'] as const;
export type PaymentClaimHolder = (typeof PAYMENT_CLAIM_HOLDERS)[number];
