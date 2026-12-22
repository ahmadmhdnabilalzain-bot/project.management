import type { BilingualText } from '../dsl/text.js';
import type { AnswerCode } from './codes.js';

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
