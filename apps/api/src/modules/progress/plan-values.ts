import { addDays, type CurvePoint, overrideCurvePpm, type WorkCalendar } from '@pm/progress';
import { type CalendarRules, civilDate, WorkingCalendar } from '../../platform/calendar/index.js';

/** Each weekly curve on `date`. */
export function weeklyPlannedPpm(
  curves: ReadonlyMap<string, readonly CurvePoint[]> | undefined,
  date: string,
): Map<string, number> {
  return new Map(
    [...(curves ?? [])].map(([nodeId, points]) => [
      nodeId,
      overrideCurvePpm(fromNothing(points), date),
    ]),
  );
}

/** A weekly curve, linear between week endings, from nothing a week before the first. */
export function fromNothing(points: readonly CurvePoint[]): CurvePoint[] {
  const [first] = points;
  if (first === undefined) return [];
  return [{ date: addDays(first.date, -7), ppm: 0 }, ...points];
}

/**
 * The calendar a locked baseline is planned with: the copy stored when it was locked, never the
 * tenant's calendar of today (RULINGS §29).
 */
export function workCalendar(stored: CalendarRules | null): WorkCalendar {
  if (stored === null) {
    return {
      isWorkingDay: () => {
        throw new Error('A locked baseline with programme dates has no stored calendar.');
      },
    };
  }
  const calendar = new WorkingCalendar(stored);
  return { isWorkingDay: (day) => calendar.isWorkingDay(civilDate(day)) };
}
