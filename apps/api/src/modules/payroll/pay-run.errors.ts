/**
 * Why a pay run was not stored or read. Typed, so that the routes (a later slice) turn each reason
 * into its problem code. No message carries an amount or a name.
 */
export type PayRunRefusal =
  | 'no_lines'
  | 'worker_twice'
  | 'line_of_another_month'
  | 'rules_differ'
  | 'not_on_payroll'
  | 'run_exists'
  | 'run_changed'
  | 'run_frozen';

export class PayRunError extends Error {
  constructor(
    readonly reason: PayRunRefusal,
    /** The workers the refusal is about, where it is about particular ones. */
    readonly workerIds: readonly string[] = [],
  ) {
    super(`Pay run refused: ${reason}`);
    this.name = 'PayRunError';
  }
}
