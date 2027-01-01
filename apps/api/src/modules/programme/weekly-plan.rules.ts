/** The week and the score of a weekly plan. Pure. */
import { fromEpochDay, toEpochDay } from '@pm/progress';

const DAYS_IN_WEEK = 7;
/** 1 January 1970 was a Thursday: three days after a Monday. */
const EPOCH_AFTER_MONDAY = 3;

export interface Week {
  /** A Monday. */
  readonly weekStart: string;
  /** The Sunday after it. */
  readonly weekEnd: string;
  readonly isOpenForCommitments: boolean;
  readonly isOpenForResults: boolean;
}

/** The Monday-to-Sunday week that holds `day`, as it stands on `today`. */
export function weekOf(day: string, today: string): Week {
  const epoch = toEpochDay(day);
  const monday = epoch - ((epoch + EPOCH_AFTER_MONDAY) % DAYS_IN_WEEK);
  const weekStart = fromEpochDay(monday);
  const weekEnd = fromEpochDay(monday + DAYS_IN_WEEK - 1);
  return {
    weekStart,
    weekEnd,
    isOpenForCommitments: weekEnd >= today,
    isOpenForResults: weekStart <= today,
  };
}

/** Percent plan complete (U-54): kept commitments over all of them; one nobody answered is not kept. */
export function score(commitments: readonly { readonly isDone: boolean | null }[]) {
  const committed = commitments.length;
  const done = commitments.filter((commitment) => commitment.isDone === true).length;
  // Rounded down, so that 100 % means every one.
  const percent = committed === 0 ? null : Math.floor((done * 100) / committed);
  return { committed, done, percent };
}
