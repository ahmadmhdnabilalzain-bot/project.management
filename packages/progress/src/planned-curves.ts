import { countWorkingDays, type WorkCalendar } from './calendar.js';
import { diffDays, fromEpochDay, type IsoDate, toEpochDay } from './dates.js';
import { inputInvalid } from './errors.js';
import { assertIntInRange, mulDivRound } from './int.js';
import { PPM_FULL } from './leaf-methods.js';
import { indexWorkingDays, type WorkingDayCount, workingDaysUpTo } from './working-day-index.js';

export interface CurvePoint {
  readonly date: IsoDate;
  /** Cumulative planned progress at `date`, in ppm. */
  readonly ppm: number;
}

/** Where a leaf's planned value comes from (design §3.3), in the order the design prefers. */
export type LeafPlan =
  | { readonly kind: 'override'; readonly points: readonly CurvePoint[] }
  | { readonly kind: 'linear'; readonly plannedStart: IsoDate; readonly plannedFinish: IsoDate };

type DayOf = (date: IsoDate) => number;

/** `toEpochDay` that checks and converts each date once: plans share many of their dates. */
function rememberedDays(): DayOf {
  const known = new Map<IsoDate, number>();
  return (date) => {
    let day = known.get(date);
    if (day === undefined) known.set(date, (day = toEpochDay(date)));
    return day;
  };
}

/** The day number of each point of a curve that is well formed. */
function pointDays(points: readonly CurvePoint[], dayOf: DayOf = toEpochDay): number[] {
  if (points.length === 0) throw inputInvalid('points', 'must not be empty');
  return points.map((point, i) => {
    const day = dayOf(point.date);
    assertIntInRange(point.ppm, `points[${i}].ppm`, 0, PPM_FULL);
    const previous = points[i - 1];
    if (previous === undefined) return day;
    if (point.date <= previous.date) throw inputInvalid('points', 'dates must strictly increase');
    if (point.ppm < previous.ppm) throw inputInvalid('points', 'ppm must not decrease');
    return day;
  });
}

/**
 * Planner-entered curve: cumulative ppm at dated points, linear in calendar days between them
 * (design §3.3 rule 1). Before the first point nothing has been planned (0). From the last point
 * on, the value stays at the last point.
 */
export function overrideCurvePpm(points: readonly CurvePoint[], asOf: IsoDate): number {
  toEpochDay(asOf);
  pointDays(points);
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
  const count: WorkingDayCount = (from, to) => countWorkingDays(calendar, from, to);
  return linearPpm(count, plannedStart, plannedFinish, asOf);
}

function linearPpm(
  count: WorkingDayCount,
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
  const total = count(plannedStart, plannedFinish);
  if (total === 0) return 0;
  return mulDivRound(count(plannedStart, asOf), PPM_FULL, total);
}

export function plannedPpmAt(plan: LeafPlan, calendar: WorkCalendar, asOf: IsoDate): number {
  return plan.kind === 'override'
    ? overrideCurvePpm(plan.points, asOf)
    : linearPlannedPpm(calendar, plan.plannedStart, plan.plannedFinish, asOf);
}

/** When a plan says the work starts and is done; null where the plan does not say. */
export interface PlannedSpan {
  readonly start: IsoDate | null;
  readonly finish: IsoDate | null;
}

/**
 * The dates of a plan. A curve starts on the last day it still stands at nothing (its first point
 * when it never does) and finishes on the first day it is full.
 */
export function plannedSpanOf(plan: LeafPlan): PlannedSpan {
  if (plan.kind === 'linear') return { start: plan.plannedStart, finish: plan.plannedFinish };
  const points = [...plan.points].sort((a, b) => a.date.localeCompare(b.date));
  const rises = points.findIndex((point) => point.ppm > 0);
  if (rises === -1) return { start: null, finish: null };
  const start = points[Math.max(rises - 1, 0)]?.date ?? null;
  const finish = points.find((point) => point.ppm >= PPM_FULL)?.date ?? null;
  return { start, finish };
}

/**
 * `plannedPpmAt` for many nodes at once. The working days are counted once, from the earliest
 * start to the latest finish, and each linear plan looks its two counts up: the cost is the
 * length of that range plus the number of nodes, not their product.
 */
export function plannedPpmByNode(
  plans: ReadonlyMap<string, LeafPlan>,
  calendar: WorkCalendar,
  asOf: IsoDate,
): Map<string, number> {
  let first: IsoDate | undefined;
  let last: IsoDate | undefined;
  for (const plan of plans.values()) {
    if (plan.kind !== 'linear') continue;
    if (first === undefined || plan.plannedStart < first) first = plan.plannedStart;
    if (last === undefined || plan.plannedFinish > last) last = plan.plannedFinish;
  }
  const count =
    first === undefined || last === undefined ? undefined : indexWorkingDays(calendar, first, last);
  return new Map(
    [...plans].map(([id, plan]) => {
      if (plan.kind === 'override') return [id, overrideCurvePpm(plan.points, asOf)];
      // Unreachable: a linear plan always gives the index its range.
      if (count === undefined) throw inputInvalid('plans', 'have no indexed range');
      return [id, linearPpm(count, plan.plannedStart, plan.plannedFinish, asOf)];
    }),
  );
}

/** A plan's values on days given as day numbers in ascending order. */
type OnDays = (days: readonly number[]) => number[];

/** One forward walk over the curve, whatever the number of days asked. */
function curveOnDays(points: readonly CurvePoint[], dayOf: DayOf): OnDays {
  const at = pointDays(points, dayOf);
  return (days) => {
    let next = 0;
    return days.map((day) => {
      while ((at[next] ?? Infinity) <= day) next += 1;
      const before = points[next - 1];
      const after = points[next];
      if (before === undefined) return 0;
      if (after === undefined) return before.ppm;
      const from = at[next - 1] ?? day;
      const to = at[next] ?? day;
      return before.ppm + mulDivRound(after.ppm - before.ppm, day - from, to - from);
    });
  };
}

type LinearPlan = Extract<LeafPlan, { kind: 'linear' }>;

/** The working days of all linear plans, counted once for their whole range. */
function linearOnDays(
  plans: readonly LinearPlan[],
  calendar: WorkCalendar,
  dayOf: DayOf,
): (plan: LinearPlan) => OnDays {
  const span = (plan: LinearPlan): { start: number; finish: number } => {
    const start = dayOf(plan.plannedStart);
    const finish = dayOf(plan.plannedFinish);
    if (finish < start) throw inputInvalid('plannedFinish', 'must not be before plannedStart');
    return { start, finish };
  };
  const spans = plans.map(span);
  const origin = spans.reduce((least, one) => Math.min(least, one.start), Infinity);
  const end = spans.reduce((most, one) => Math.max(most, one.finish), -Infinity);
  const upTo =
    spans.length === 0 ? [] : workingDaysUpTo(calendar, fromEpochDay(origin), fromEpochDay(end));
  /** Working days from the first day of the range to `day`, which lies inside it. */
  const counted = (day: number): number => upTo[day - origin + 1] ?? 0;

  return (plan) => {
    const { start, finish } = span(plan);
    const before = counted(start - 1);
    const total = counted(finish) - before;
    return (days) =>
      days.map((day) => {
        if (day < start) return 0;
        if (day >= finish) return PPM_FULL;
        return total === 0 ? 0 : mulDivRound(counted(day) - before, PPM_FULL, total);
      });
  };
}

/**
 * `plannedPpmAt` for many nodes on many dates, for a series: each plan is checked once, the working
 * days are counted once and each curve is walked once. The values of a node stand in the order of
 * `dates`, which strictly increase.
 */
export function plannedSeriesByNode(
  plans: ReadonlyMap<string, LeafPlan>,
  calendar: WorkCalendar,
  dates: readonly IsoDate[],
): Map<string, readonly number[]> {
  const dayOf = rememberedDays();
  const days = dates.map(dayOf);
  if (days.some((day, i) => day <= (days[i - 1] ?? -Infinity))) {
    throw inputInvalid('dates', 'must strictly increase');
  }
  const linear = linearOnDays(
    [...plans.values()].filter((plan) => plan.kind === 'linear'),
    calendar,
    dayOf,
  );
  return new Map(
    [...plans].map(([id, plan]) => [
      id,
      (plan.kind === 'override' ? curveOnDays(plan.points, dayOf) : linear(plan))(days),
    ]),
  );
}
