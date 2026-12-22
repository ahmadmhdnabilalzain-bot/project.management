import type { BilingualText } from '../dsl/text.js';
import { ANSWER_CODES, type AnswerCode } from './codes.js';

/** One problem in an answers document. It carries no answer data. */
export interface AnswerIssue {
  readonly code: AnswerCode;
  /** `['values', field]`, or `['values', section, rowId, field]`: row ids survive a reorder. */
  readonly path: readonly (string | number)[];
  readonly params: Readonly<Record<string, string | number>>;
  /** The author's own message, for a failed rule. */
  readonly message?: BilingualText;
}

export const answerIssue = (
  code: AnswerCode,
  path: AnswerIssue['path'],
  params: AnswerIssue['params'] = {},
): AnswerIssue => ({ code, path, params });

/** The problems of one document. Keeps the first `limit`, so a small form cannot flood a reply. */
export class IssueList {
  private readonly kept: AnswerIssue[] = [];
  private truncated = false;

  constructor(private readonly limit: number) {}

  push(issue: AnswerIssue): void {
    if (this.kept.length < this.limit) this.kept.push(issue);
    else this.truncated = true;
  }

  some(matches: (issue: AnswerIssue) => boolean): boolean {
    return this.kept.some(matches);
  }

  report(): readonly AnswerIssue[] {
    if (!this.truncated) return this.kept;
    return [...this.kept, answerIssue(ANSWER_CODES.truncated, ['values'], { limit: this.limit })];
  }
}
