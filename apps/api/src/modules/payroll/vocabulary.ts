/** The states of a pay run (design `docs/design/payroll.md` section 9). */
export const PAY_RUN_STATUSES = [
  'draft',
  'calculated',
  'in_review',
  'approved',
  'submitted',
  'accepted',
  'closed',
] as const;
export type PayRunStatus = (typeof PAY_RUN_STATUSES)[number];

/** The states in which the figures may still be worked out again. The database holds the same. */
export const RECALCULABLE_STATUSES = ['draft', 'calculated'] as const satisfies PayRunStatus[];

export const PAY_LINE_STATUSES = ['ready', 'blocked'] as const;
export type PayLineStatus = (typeof PAY_LINE_STATUSES)[number];
