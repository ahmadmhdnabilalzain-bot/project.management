import type { LintIssue } from '@pm/forms';

/** A hostile document has an issue in every field, each with two messages. */
export const MAX_REPORTED_ISSUES = 200;

export const reportedIssues = (issues: readonly LintIssue[]): readonly LintIssue[] =>
  issues.slice(0, MAX_REPORTED_ISSUES);

export const omittedIssues = (issues: readonly LintIssue[]): number =>
  Math.max(0, issues.length - MAX_REPORTED_ISSUES);
