/**
 * Who may take which step of a pay run (design `docs/design/payroll.md` section 9). Pure, so that
 * the screen's buttons and the refusal of a step come from one place. The database holds the order
 * of the states and the second person again.
 */
import { PAYROLL_PROBLEM_CODES, type PayrollProblemCode } from '@pm/contracts';
import { type PayRunStatus, RECALCULABLE_STATUSES } from './vocabulary.js';

export const PAY_RUN_STEPS = ['submit', 'approve', 'return'] as const;
export type PayRunStep = (typeof PAY_RUN_STEPS)[number];

export const STEP_PERMISSIONS = {
  submit: 'payroll:prepare',
  approve: 'payroll:approve',
  return: 'payroll:approve',
} as const;

/** Whether the figures may be worked out again; the database holds the same. */
export const mayRecalculate = (status: PayRunStatus): boolean =>
  (RECALCULABLE_STATUSES as readonly string[]).includes(status);

const FROM: Readonly<Record<PayRunStep, PayRunStatus>> = {
  submit: 'calculated',
  approve: 'in_review',
  return: 'in_review',
};

export interface RunForStep {
  readonly status: PayRunStatus;
  readonly calculatedBy: string | null;
  readonly submittedBy: string | null;
  readonly blockedLines: number;
  /** The person changed pay terms of somebody on the run since its month began. */
  readonly changedTerms: boolean;
}

/** Why the step is refused to this person, or nothing when it may be taken. */
export function stepRefusal(
  step: PayRunStep,
  run: RunForStep,
  userId: string,
): PayrollProblemCode | undefined {
  if (run.status !== FROM[step]) return PAYROLL_PROBLEM_CODES.payRunStepNotAllowed;
  if (step === 'submit' && run.blockedLines > 0) {
    return PAYROLL_PROBLEM_CODES.payRunHasBlockedLines;
  }
  const prepared = userId === run.calculatedBy || userId === run.submittedBy || run.changedTerms;
  if (step === 'approve' && prepared) return PAYROLL_PROBLEM_CODES.payRunSecondPerson;
  return undefined;
}
