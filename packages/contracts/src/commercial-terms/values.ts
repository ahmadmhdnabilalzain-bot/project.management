/**
 * The closed sets of contract terms, notices and events (`docs/design/commercial.md`, C-3). The
 * database CHECK constraints are built from these. No term has a default (R-46).
 */

/** Terms that state no amount: every party of the contract reads them. */
export const TERM_KEYS = [
  'claim_notice_period_days',
  'detailed_claim_period_days',
  'notice_reply_period_days',
  'certification_period_days',
  'payment_period_days',
  'time_for_completion_days',
  'payment_due_basis',
  'governing_law',
  'dispute_forum',
] as const;
export type TermKey = (typeof TERM_KEYS)[number];

/** The terms that are a number of calendar days, and so can drive a due date. */
export const PERIOD_TERM_KEYS = [
  'claim_notice_period_days',
  'detailed_claim_period_days',
  'notice_reply_period_days',
  'certification_period_days',
  'payment_period_days',
  'time_for_completion_days',
] as const satisfies readonly TermKey[];
export type PeriodTermKey = (typeof PERIOD_TERM_KEYS)[number];

export const PAYMENT_DUE_BASES = ['certificate_date', 'invoice_receipt'] as const;
export type PaymentDueBasis = (typeof PAYMENT_DUE_BASES)[number];

export const isPeriodTerm = (key: TermKey): key is PeriodTermKey =>
  (PERIOD_TERM_KEYS as readonly string[]).includes(key);

/** Terms that state a percentage of the value, in basis points: money (spec 05 section 3.3). */
export const RATE_TERM_KEYS = [
  'retention_rate',
  'retention_cap_rate',
  'advance_rate',
  'delay_damages_cap_rate',
] as const;
/** Terms that state an amount: money. */
export const AMOUNT_TERM_KEYS = ['delay_damages_per_day', 'minimum_certificate'] as const;

export const MONEY_TERM_KEYS = [...RATE_TERM_KEYS, ...AMOUNT_TERM_KEYS] as const;
export type MoneyTermKey = (typeof MONEY_TERM_KEYS)[number];

export const isRateTerm = (key: MoneyTermKey): boolean =>
  (RATE_TERM_KEYS as readonly string[]).includes(key);

export const NOTICE_KINDS = [
  'claim',
  'delay',
  'payment',
  'suspension',
  'hindrance',
  'quantity_excess',
  'other',
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** `open` until an answer is recorded or the sender withdraws it. Never a finding on time bar. */
export const NOTICE_STATUSES = ['open', 'replied', 'withdrawn'] as const;
export type NoticeStatus = (typeof NOTICE_STATUSES)[number];

export const NOTICE_CLOSE_STATUSES = ['replied', 'withdrawn'] as const;
export type NoticeCloseStatus = (typeof NOTICE_CLOSE_STATUSES)[number];

/** Nothing after handover to the client (L-049): no defects-period events. */
export const CONTRACT_EVENT_KINDS = ['site_possession', 'commencement', 'taking_over'] as const;
export type ContractEventKind = (typeof CONTRACT_EVENT_KINDS)[number];

/** What the mobilisation checklist of a contract holds (BP-2.3.2). No kind has a default due date. */
export const MOBILISATION_KINDS = [
  'site_offices',
  'hoarding',
  'signboard',
  'temporary_power',
  'temporary_water',
  'site_security',
  'permit_to_start',
  'other',
] as const;
export type MobilisationKind = (typeof MOBILISATION_KINDS)[number];
