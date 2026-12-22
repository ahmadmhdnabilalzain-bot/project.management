import { PROBLEM_CODES, type ProblemCode, type ProblemFieldError } from '@pm/contracts';
import type { LintIssue } from '@pm/forms';
import { DomainError } from '../../platform/errors/domain-error.js';
import { omittedIssues, reportedIssues } from './reported-issues.js';

const NOT_FOUND = 404;
const UNPROCESSABLE = 422;

export class FormTemplateError extends DomainError {
  constructor(
    code: ProblemCode,
    message: string,
    options?: { readonly cause?: unknown; readonly fieldErrors?: readonly ProblemFieldError[] },
    status: number = UNPROCESSABLE,
  ) {
    super(code, status, message, options);
  }
}

/** One wording for "no such record" and "another tenant's record" (ruling R3 and R4). */
export const formNotFound = (): FormTemplateError =>
  new FormTemplateError(
    PROBLEM_CODES.notFound,
    'The requested resource was not found.',
    undefined,
    NOT_FOUND,
  );

export const definitionInvalid = (issues: readonly LintIssue[]): FormTemplateError =>
  new FormTemplateError(
    PROBLEM_CODES.formDefinitionInvalid,
    omittedIssues(issues) === 0
      ? 'The form definition does not pass the publish checks.'
      : `The form definition does not pass the publish checks (${String(omittedIssues(issues))} more issues not listed).`,
    {
      fieldErrors: reportedIssues(issues).map((found) => ({
        path: ['document', ...found.path].join('.'),
        message: found.message,
      })),
    },
  );

export const keyTaken = (cause: unknown): FormTemplateError =>
  new FormTemplateError(PROBLEM_CODES.formKeyTaken, 'A form with this key already exists.', {
    cause,
  });

export const sameAuthorAndPublisher = (): FormTemplateError =>
  new FormTemplateError(
    PROBLEM_CODES.segregationOfDuties,
    'A critical form is published by someone other than the person who last edited it.',
  );

export const versionRevoked = (): FormTemplateError =>
  new FormTemplateError(
    PROBLEM_CODES.formVersionRevoked,
    'This version is revoked, which is final.',
  );

export const versionNotPublished = (): FormTemplateError =>
  new FormTemplateError(
    PROBLEM_CODES.formVersionNotPublished,
    'Only a published version can be retired.',
  );
