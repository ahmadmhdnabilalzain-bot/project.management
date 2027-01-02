import type { PayRunStatus } from '@pm/contracts';

export { PAY_LINE_STATUSES, PAY_RUN_STATUSES } from '@pm/contracts';
export type { PayLineStatus, PayRunStatus } from '@pm/contracts';

/** The states in which the figures may still be worked out again. The database holds the same. */
export const RECALCULABLE_STATUSES = ['draft', 'calculated'] as const satisfies PayRunStatus[];
