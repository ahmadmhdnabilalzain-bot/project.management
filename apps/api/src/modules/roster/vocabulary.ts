/** Status values of the roster tables. The database `CHECK`s are built from these lists. */
export const TRADE_STATUSES = ['active', 'retired'] as const;
export const WORKER_STATUSES = ['active', 'offboarded'] as const;
export const ASSIGNMENT_STATUSES = ['planned', 'active', 'ended'] as const;
