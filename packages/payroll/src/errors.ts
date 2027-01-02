/** A caller passed a value that no valid record can produce: a bug upstream, not a business rule. */
export type PayrollErrorCode = 'PAYROLL_INPUT_INVALID';

/** Never carries an amount: errors reach logs, and logs hold no pay (design payroll.md §1). */
export class PayrollError extends Error {
  readonly code: PayrollErrorCode = 'PAYROLL_INPUT_INVALID';
  readonly field: string;

  constructor(field: string, reason: string) {
    super(`PAYROLL_INPUT_INVALID: ${field} ${reason}`);
    this.name = 'PayrollError';
    this.field = field;
  }
}

export function assertWhole(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PayrollError(field, 'must be a whole number, zero or more');
  }
}
