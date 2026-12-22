import { FORM_DEFINITION_INVALID } from './codes.js';
import type { LintIssue } from './types.js';

/** Thrown by `assertDefinition` and `compileForm`. The API maps it to a 422 problem with the issues. */
export class FormDefinitionError extends Error {
  readonly code = FORM_DEFINITION_INVALID;
  readonly issues: readonly LintIssue[];

  constructor(issues: readonly LintIssue[]) {
    super(`Form definition is invalid: ${issues.map((found) => found.code).join(', ')}`);
    this.name = 'FormDefinitionError';
    this.issues = issues;
  }
}
