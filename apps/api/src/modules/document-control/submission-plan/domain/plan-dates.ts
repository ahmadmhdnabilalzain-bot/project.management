/**
 * What follows from the dates of a planned submission (design M23 section 3.1). Pure: today is
 * given, in the UAE, and every count is in calendar days.
 */
import type { SubmissionProgress, SubmittalKind } from '@pm/contracts';

const DUE_SOON_DAYS = 7;
const MS_PER_DAY = 86_400_000;

/** The review periods of design M23 section 3.2: 14 days, 7 for method statements and RAMS. */
export const defaultReviewDays = (kind: SubmittalKind): number =>
  kind === 'method_statement' || kind === 'rams' ? 7 : 14;

const dayOf = (date: string): number => Date.parse(`${date}T00:00:00Z`) / MS_PER_DAY;
const dateOf = (day: number): string => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);

export interface PlannedDates {
  readonly plannedSubmitDate: string;
  readonly reviewDays: number;
  readonly leadTimeDays: number;
  readonly requiredOnSiteDate: string | null;
  readonly submitted: boolean;
  /** A submittal is linked that the reader may not see, so nothing is claimed about it. */
  readonly unseen: boolean;
  readonly withdrawn: boolean;
}

export interface DerivedDates {
  readonly latestSubmitDate: string | null;
  readonly plannedTooLate: boolean;
  readonly progress: SubmissionProgress | null;
}

/** Two review periods, so that one resubmission still fits before the material is ordered. */
function latestSubmitDateOf(item: PlannedDates): string | null {
  if (item.requiredOnSiteDate === null) return null;
  return dateOf(dayOf(item.requiredOnSiteDate) - item.leadTimeDays - 2 * item.reviewDays);
}

function progressOf(item: PlannedDates, today: string): SubmissionProgress | null {
  if (item.submitted) return 'submitted';
  if (item.withdrawn || item.unseen) return null;
  const left = dayOf(item.plannedSubmitDate) - dayOf(today);
  if (left < 0) return 'late';
  return left <= DUE_SOON_DAYS ? 'due_soon' : null;
}

export function derivedDates(item: PlannedDates, today: string): DerivedDates {
  const latestSubmitDate = latestSubmitDateOf(item);
  return {
    latestSubmitDate,
    plannedTooLate:
      !item.submitted &&
      !item.unseen &&
      !item.withdrawn &&
      latestSubmitDate !== null &&
      item.plannedSubmitDate > latestSubmitDate,
    progress: progressOf(item, today),
  };
}
