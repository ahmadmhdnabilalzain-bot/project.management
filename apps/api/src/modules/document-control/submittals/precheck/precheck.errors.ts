import { DOCUMENT_CONTROL_PROBLEM_CODES, type PrecheckFinding } from '@pm/contracts';
import { DomainError } from '../../../../platform/errors/domain-error.js';

/** Says which file and check, never what the file says. */
export function assertNothingBlocked(blocked: readonly PrecheckFinding[] = []): void {
  if (blocked.length === 0) return;
  throw new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.preSubmissionCheckFailed,
    422,
    'A file does not pass the checks of this project. Correct it and upload it again.',
    {
      fieldErrors: blocked.map(({ checkKey, attachmentId, detailCode }) => ({
        path: `checks.${checkKey}.files.${attachmentId}`,
        message: detailCode ?? checkKey,
      })),
    },
  );
}
