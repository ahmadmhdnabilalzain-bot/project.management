import type { FormField, FormFieldOf } from '../dsl/definition.js';
import { ANSWER_CODES, type AnswerCode } from './codes.js';
import type { CheckAnswer } from './leaf-options.js';

/**
 * `lock` is `submit` without the signature fields: what is frozen and then signed
 * (design §2.4.5). No expression may read a signature, so the two modes cannot disagree.
 */
export type ValidateMode = 'draft' | 'submit' | 'lock';

export interface ValidateContext {
  readonly mode: ValidateMode;
  /**
   * The clock, passed in because this package has none: today in the site's time zone and
   * the latest instant accepted (server receive time plus skew). `null` skips the check,
   * which only a client may do (design §2.4.2).
   */
  readonly notFuture: { readonly today: string; readonly latestInstant: string } | null;
}

/** Problems with a present answer that depend on the clock or on the mode. */
export function answerProblem(
  field: FormField,
  answer: unknown,
  context: ValidateContext,
): AnswerCode | undefined {
  if (isInFuture(field, answer, context)) return ANSWER_CODES.inFuture;
  return context.mode === 'draft' ? undefined : incomplete(field, answer);
}

function isInFuture(field: FormField, answer: unknown, { notFuture }: ValidateContext): boolean {
  if (notFuture === null || typeof answer !== 'string') return false;
  if (field.type === 'date') return field.notFuture === true && answer > notFuture.today;
  if (field.type !== 'datetime') return false;
  return field.notFuture === true && answer > notFuture.latestInstant;
}

/** What a draft may still lack but a submission may not. */
function incomplete(field: FormField, answer: unknown): AnswerCode | undefined {
  if (field.type === 'choice' && Array.isArray(answer)) {
    return answer.length < (field.minSelected ?? 0) ? ANSWER_CODES.selectionCount : undefined;
  }
  if (field.type === 'attachment' && Array.isArray(answer)) {
    return answer.length < (field.min ?? 0) ? ANSWER_CODES.attachmentCount : undefined;
  }
  if (field.type !== 'check') return undefined;
  return lacksNote(field, answer as CheckAnswer) ? ANSWER_CODES.noteRequired : undefined;
}

function lacksNote(field: FormFieldOf<'check'>, { value, note }: CheckAnswer): boolean {
  if (note !== undefined) return false;
  if (value === 'na') return field.naRequiresReason === true || field.note === 'required_on_na';
  return field.note === 'required_on_fail' && value !== (field.passValue ?? 'yes');
}
