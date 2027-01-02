import { PROBLEM_CODES, type ProblemCode, type ProblemParams } from '@pm/contracts';
import { ProgressError } from '@pm/progress';
import { DomainError } from '../../platform/errors/domain-error.js';

const FORBIDDEN = 403;
const NOT_FOUND = 404;
const UNPROCESSABLE = 422;

/** Reasons the progress commands refuse a request, each with its one problem code. */
export const PROGRESS_REFUSALS = {
  referenceInvalid: { code: PROBLEM_CODES.referenceInvalid, status: UNPROCESSABLE },
  nodeNotLeaf: { code: PROBLEM_CODES.progressNodeNotLeaf, status: UNPROCESSABLE },
  nodeNotConfigured: { code: PROBLEM_CODES.progressNodeNotConfigured, status: UNPROCESSABLE },
  stepOrderInvalid: { code: PROBLEM_CODES.progressStepOrderInvalid, status: UNPROCESSABLE },
  claimBelowCertified: { code: PROBLEM_CODES.progressClaimBelowCertified, status: UNPROCESSABLE },
  commentRequired: {
    code: PROBLEM_CODES.progressVerificationCommentRequired,
    status: UNPROCESSABLE,
  },
  holdPointBlocked: { code: PROBLEM_CODES.progressHoldPointBlocked, status: UNPROCESSABLE },
  claimReplaced: { code: PROBLEM_CODES.progressClaimSuperseded, status: UNPROCESSABLE },
  ownEntry: { code: PROBLEM_CODES.segregationOfDuties, status: UNPROCESSABLE },
  readOnlyParty: { code: PROBLEM_CODES.forbidden, status: FORBIDDEN },
  notApprover: { code: PROBLEM_CODES.forbidden, status: FORBIDDEN },
  weightIncomplete: { code: PROBLEM_CODES.progressWeightIncomplete, status: UNPROCESSABLE },
  weightNotPositive: { code: PROBLEM_CODES.progressWeightNotPositive, status: UNPROCESSABLE },
  weightSumInvalid: { code: PROBLEM_CODES.progressWeightSumInvalid, status: UNPROCESSABLE },
  weightSetNotDraft: { code: PROBLEM_CODES.progressWeightSetNotDraft, status: UNPROCESSABLE },
  wbsEmpty: { code: PROBLEM_CODES.progressWbsEmpty, status: UNPROCESSABLE },
  noMainContractor: { code: PROBLEM_CODES.progressNoMainContractor, status: UNPROCESSABLE },
  notFound: { code: PROBLEM_CODES.notFound, status: NOT_FOUND },
  importInvalid: { code: PROBLEM_CODES.baselineImportInvalid, status: UNPROCESSABLE },
  importFileUnusable: { code: PROBLEM_CODES.baselineImportFileUnusable, status: UNPROCESSABLE },
  importCommitted: { code: PROBLEM_CODES.baselineImportCommitted, status: UNPROCESSABLE },
  noDraftBaseline: { code: PROBLEM_CODES.baselineNoDraft, status: UNPROCESSABLE },
  baselineLocked: { code: PROBLEM_CODES.baselineLocked, status: UNPROCESSABLE },
  baselineNotSubmitted: { code: PROBLEM_CODES.baselineNotSubmitted, status: UNPROCESSABLE },
  baselineAlreadySubmitted: { code: PROBLEM_CODES.baselineAlreadySubmitted, status: UNPROCESSABLE },
  baselineNotApproved: { code: PROBLEM_CODES.baselineNotApproved, status: UNPROCESSABLE },
  baselineChanged: { code: PROBLEM_CODES.baselineChanged, status: UNPROCESSABLE },
  baselineNoActiveWeights: { code: PROBLEM_CODES.baselineNoActiveWeights, status: UNPROCESSABLE },
  baselineReasonRequired: { code: PROBLEM_CODES.baselineReasonRequired, status: UNPROCESSABLE },
  baselineNotLocked: { code: PROBLEM_CODES.baselineNotLocked, status: UNPROCESSABLE },
  baselineAlreadyAcknowledged: {
    code: PROBLEM_CODES.baselineAlreadyAcknowledged,
    status: UNPROCESSABLE,
  },
  milestoneDuplicate: { code: PROBLEM_CODES.milestoneDuplicate, status: UNPROCESSABLE },
  reportExists: { code: PROBLEM_CODES.progressReportExists, status: UNPROCESSABLE },
  reportNotReady: { code: PROBLEM_CODES.progressReportNotReady, status: UNPROCESSABLE },
  milestoneCertified: { code: PROBLEM_CODES.recordStateInvalid, status: UNPROCESSABLE },
} as const satisfies Record<string, { readonly code: ProblemCode; readonly status: number }>;

export type ProgressRefusal = keyof typeof PROGRESS_REFUSALS;

export class ProgressCommandError extends DomainError {
  constructor(
    refusal: ProgressRefusal,
    message: string,
    options?: { readonly cause?: unknown; readonly clientParams?: ProblemParams },
  ) {
    const { code, status } = PROGRESS_REFUSALS[refusal];
    super(code, status, message, options);
  }
}

/**
 * The domain errors of `@pm/progress` a caller can cause. Anything else (a broken stored step
 * configuration, for example) is a server fault and is rethrown unchanged.
 */
export function translateProgressError(error: unknown): unknown {
  if (!(error instanceof ProgressError)) return error;
  if (error.code === 'PROGRESS_STEP_ORDER_INVALID') {
    return new ProgressCommandError(
      'stepOrderInvalid',
      'A step was ticked before an earlier one.',
      { cause: error },
    );
  }
  if (error.code === 'PROGRESS_CLAIM_BELOW_CERTIFIED') {
    return new ProgressCommandError(
      'claimBelowCertified',
      'The claim is below the certified value. Give a correction reason.',
      { cause: error },
    );
  }
  return error;
}
