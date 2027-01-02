export const BUDGET_LIST_MAX = 500;
export const BUDGET_ALLOCATIONS_MAX = 20;
export const BUDGET_NAME_MAX = 200;
/**
 * Whole fils, for one line and for all that is committed on one cost code. A full budget of the
 * largest lines still adds up to an exact integer.
 */
export const BUDGET_AMOUNT_MAX = 10_000_000_000_000;
/** What a cost code looks like, for example `03.10` or `A-2`. It holds no free words. */
export const COST_CODE_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,23}$/u;
