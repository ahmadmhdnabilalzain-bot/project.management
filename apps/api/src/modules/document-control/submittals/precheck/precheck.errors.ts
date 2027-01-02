import {
  DOCUMENT_CONTROL_PROBLEM_CODES,
  type PrecheckFinding,
  type ProblemFieldError,
} from '@pm/contracts';
import { DomainError } from '../../../../platform/errors/domain-error.js';

/** What of the file a failed check speaks of. */
function fieldsOf({ checkKey, expected }: PrecheckFinding): readonly string[] {
  if (checkKey === 'title_block_present') return expected?.split(', ') ?? ['titleBlock'];
  return [checkKey === 'revision_scheme' ? 'revision' : 'filename'];
}

/**
 * One entry per failing file and field (design 02 §2.4.7). The file is named by its place in the
 * revision's set, never by an id.
 */
export function blockedErrors(
  findings: readonly PrecheckFinding[],
  fileIds: readonly string[],
): readonly ProblemFieldError[] {
  return findings
    .filter((found) => found.result === 'fail' && found.severity === 'block')
    .flatMap((found) =>
      fieldsOf(found).map((field) => ({
        path: `checks.${found.checkKey}.files.${String(fileIds.indexOf(found.attachmentId))}.${field}`,
        message: found.detailCode ?? found.checkKey,
      })),
    );
}

/** Says which file and check, never what the file says. */
export function assertNothingBlocked(blocked: readonly ProblemFieldError[] = []): void {
  if (blocked.length === 0) return;
  throw new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.preSubmissionCheckFailed,
    422,
    'A file does not pass the checks of this project. Correct it and upload it again.',
    { fieldErrors: blocked },
  );
}
