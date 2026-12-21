import { countWorkingDays, type WorkCalendar } from './calendar.js';
import { diffDays, type IsoDate, toEpochDay } from './dates.js';
import { inputInvalid } from './errors.js';
import { assertIntInRange, mulDivRound } from './int.js';
import { PPM_FULL } from './leaf-methods.js';

export interface CurvePoint {
  readonly date: IsoDate;
  /** Cumulative planned progress at `date`, in ppm. */
  readonly ppm: number;
}

/** Where a leaf's planned value comes from (design §3.3), in the order the design prefers. */
export type LeafPlan =
  | { readonly kind: 'override'; readonly points: readonly CurvePoint[] }
  | { readonly kind: 'linear'; readonly plannedStart: IsoDate; readonly plannedFinish: IsoDate };

/**
 * Planner-entered curve: cumulative ppm at dated points, linear in calendar days between them
 * (design §3.3 rule 1). Before the first point nothing has been planned (0). From the last point
 * on, the value stays at the last point.
 */
export function overrideCurvePpm(points: readonly CurvePoint[], asOf: IsoDate): number {
  toEpochDay(asOf);
  if (points.length === 0) throw inputInvalid('points', 'must not be empty');
  points.forEach((point, i) => {
    toEpochDay(point.date);
    assertIntInRange(point.ppm, `points[${i}].ppm`, 0, PPM_FULL);
    const previous = points[i - 1];
    if (previous === undefined) return;
    if (point.date <= previous.date) throw inputInvalid('points', 'dates must strictly increase');
    if (point.ppm < previous.ppm) throw inputInvalid('points', 'ppm must not decrease');
  });
  const next = points.findIndex((point) => point.date > asOf);
  if (next === 0) return 0;
  const before = points[(next === -1 ? points.length : next) - 1];
  const after = next === -1 ? undefined : points[next];
  if (before === undefined) return 0;
  if (after === undefined) return before.ppm;
  const gain = mulDivRound(
    after.ppm - before.ppm,
    diffDays(before.date, asOf),
    diffDays(before.date, after.date),
  );
  return before.ppm + gain;
}

/**
 * Linear distribution over working days (design §3.3 rule 2). With `N` working days from start to
 * finish inclusive and `k` from start to `asOf` inclusive: 0 before the start, `round(k × 10^6 / N)`
 * during, 10^6 from the finish on. A day off carries the previous value. If no working day lies in
 * the span (`N = 0`), the value steps from 0 to 10^6 on the finish date.
 */
export function linearPlannedPpm(
  calendar: WorkCalendar,
  plannedStart: IsoDate,
  plannedFinish: IsoDate,
  asOf: IsoDate,
): number {
  // The comparisons below are string comparisons, which only order well-formed dates.
  toEpochDay(plannedStart);
  toEpochDay(plannedFinish);
  toEpochDay(asOf);
  if (plannedFinish < plannedStart) {
    throw inputInvalid('plannedFinish', 'must not be before plannedStart');
  }
  if (asOf < plannedStart) return 0;
  if (asOf >= plannedFinish) return PPM_FULL;
  const total = countWorkingDays(calendar, plannedStart, plannedFinish);
  if (total === 0) return 0;
  return mulDivRound(countWorkingDays(calendar, plannedStart, asOf), PPM_FULL, total);
}

export function plannedPpmAt(plan: LeafPlan, calendar: WorkCalendar, asOf: IsoDate): number {
  return plan.kind === 'override'
    ? overrideCurvePpm(plan.points, asOf)
    : linearPlannedPpm(calendar, plan.plannedStart, plan.plannedFinish, asOf);
}
