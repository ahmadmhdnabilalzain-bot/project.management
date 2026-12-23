import { addDays, civilDate, dubaiDateOf } from '../../../../platform/calendar/civil-date.js';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';

/** The days offered for sending a returned submittal again, when the reviewer names none. */
export const RESUBMISSION_DAYS = 7;

/** The outcomes that send a submittal back, so that a date to send it again means something. */
export const sendsBack = (outcome: string | null): boolean =>
  outcome === 'revise_and_resubmit' || outcome === 'rejected';

const refused = (message: string) =>
  new RequestValidationError([{ path: 'resubmissionDueOn', message }]);

/**
 * The date a decision fixes, or null where it fixes none: only the consultant's answer that sends
 * the submittal back has one, and it lies after today in the UAE.
 */
export function resubmissionDue(
  step: { readonly stepKey: string; readonly outcome: string | null },
  given: string | undefined,
  now: Date,
): string | null {
  if (step.stepKey !== 'consultantReview' || !sendsBack(step.outcome)) {
    if (given === undefined) return null;
    throw refused('NOT_ASKED_WITH_THIS_DECISION');
  }
  const today = dubaiDateOf(now);
  if (given === undefined) return addDays(today, RESUBMISSION_DAYS);
  if (civilDate(given) <= today) throw refused('MUST_BE_AFTER_TODAY');
  return given;
}
