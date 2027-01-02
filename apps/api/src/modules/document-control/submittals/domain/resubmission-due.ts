import {
  addDays,
  civilDate,
  type CivilDate,
  dubaiDateOf,
} from '../../../../platform/calendar/civil-date.js';
import {
  workingDayFrom,
  type WorkingCalendar,
} from '../../../../platform/calendar/working-calendar.js';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';
import { answersTheContractor } from './review-chain.js';

/** The days offered for sending a returned submittal again, when the reviewer names none. */
export const RESUBMISSION_DAYS = 7;
/** The furthest a date may lie: a mistyped year would otherwise be signed for good. */
export const RESUBMISSION_LIMIT_DAYS = 180;

/** The outcomes that send a submittal back, so that a date to send it again means something. */
export const sendsBack = (outcome: string | null): boolean =>
  outcome === 'revise_and_resubmit' || outcome === 'rejected';

/**
 * Two reviews side by side answer one revision once. The date the first named stands while it is
 * still ahead: the other reviewer may not sign a different one.
 */
export function assertSameDate(kept: CivilDate, given: string | undefined): void {
  if (given !== undefined && given !== kept) throw refused(`ALREADY_SET:${kept}`);
}

/** The date already fixed on a revision, while it can still be met. */
export const dateStillAhead = (kept: string | null, now: Date): CivilDate | undefined =>
  kept !== null && civilDate(kept) > dubaiDateOf(now) ? civilDate(kept) : undefined;

const refused = (message: string) =>
  new RequestValidationError([{ path: 'resubmissionDueOn', message }]);

/** The date offered today: seven days on, moved past a weekend or a holiday. */
export const proposedResubmission = (calendar: WorkingCalendar, now: Date): CivilDate =>
  workingDayFrom(calendar, addDays(dubaiDateOf(now), RESUBMISSION_DAYS));

/**
 * The date a decision fixes, or null where it fixes none: only the consultant's answer that sends
 * the submittal back has one. It is a working day after today in the UAE.
 */
export function resubmissionDue(
  step: { readonly stepKey: string; readonly outcome: string | null },
  given: string | undefined,
  { calendar, now }: { readonly calendar: WorkingCalendar; readonly now: Date },
): string | null {
  if (!answersTheContractor(step.stepKey) || !sendsBack(step.outcome)) {
    if (given === undefined) return null;
    throw refused('NOT_ASKED_WITH_THIS_DECISION');
  }
  if (given === undefined) return proposedResubmission(calendar, now);
  const today = dubaiDateOf(now);
  const day = civilDate(given);
  if (day <= today) throw refused('MUST_BE_AFTER_TODAY');
  if (day > addDays(today, RESUBMISSION_LIMIT_DAYS)) throw refused('TOO_FAR_AHEAD');
  // The reviewer named it, so it is not moved for them: they are told the next working day.
  if (!calendar.isWorkingDay(day)) throw refused(`DAY_OFF:${workingDayFrom(calendar, day)}`);
  return day;
}
