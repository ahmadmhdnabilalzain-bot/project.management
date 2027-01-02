/**
 * The closed sets of subcontracts and back-charges (`docs/design/commercial.md`, C-6). The database
 * CHECK constraints are built from these.
 */
export const SUBCONTRACT_PRICING = ['lump_sum', 're_measured', 'labour_only'] as const;
export type SubcontractPricing = (typeof SUBCONTRACT_PRICING)[number];

/** `applied` (deducted in a subcontract certificate) arrives with the certificates (C-7). */
export const BACK_CHARGE_STATUSES = [
  'raised',
  'notified',
  'agreed',
  'disputed',
  'withdrawn',
] as const;
export type BackChargeStatus = (typeof BACK_CHARGE_STATUSES)[number];

/** What the main contractor records of the subcontractor's answer. */
export const BACK_CHARGE_ANSWERS = ['agreed', 'disputed'] as const;
export type BackChargeAnswer = (typeof BACK_CHARGE_ANSWERS)[number];

/** The states each step is taken from. The database holds the same table. */
export const BACK_CHARGE_STEPS = {
  change: ['raised'],
  notify: ['raised'],
  answer: ['notified', 'disputed'],
  withdraw: ['raised', 'notified', 'disputed'],
} as const satisfies Record<string, readonly BackChargeStatus[]>;
export type BackChargeStep = keyof typeof BACK_CHARGE_STEPS;

export const backChargeAllows = (step: BackChargeStep, status: BackChargeStatus): boolean =>
  (BACK_CHARGE_STEPS[step] as readonly BackChargeStatus[]).includes(status);
