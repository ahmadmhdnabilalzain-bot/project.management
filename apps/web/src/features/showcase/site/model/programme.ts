/**
 * The programme's figures, all computed from the activities with `@pm/progress`: planned and
 * actual progress, the forecast, float and the critical path. A day is a whole number of days from
 * today, and every day counts as a working day, as in the example data.
 */
import {
  carryForwardFinish,
  createCalendar,
  diffDays,
  lagMilliWorkingDays,
  linearPlannedPpm,
} from '@pm/progress';
import { dayFrom } from '../../seed';
import type { ActivitySeed, ProjectSeed } from '../data';

const PPM = 1_000_000;
const calendar = createCalendar({ nonWorkingWeekdays: [], holidays: [] });
/** Day numbers are turned into dates from one fixed day: only the differences matter here. */
const ANCHOR = '2030-01-01';
const iso = (day: number) => dayFrom(ANCHOR, day);

/** Share of a span of days that has passed at the end of `at`, 0 to 1. */
export function elapsed(start: number, finish: number, at: number): number {
  return linearPlannedPpm(calendar, iso(start), iso(Math.max(start, finish)), iso(at)) / PPM;
}

export interface Activity extends ActivitySeed {
  /** Forecast start and finish: actual where there is one. */
  readonly start: number;
  readonly finish: number;
  /** Days of total float; negative when a milestone is missed. `null` once finished. */
  readonly float: number | null;
  readonly critical: boolean;
  /** Part of the whole project, in percent. */
  readonly share: number;
  /** Planned share of the activity today, 0 to 1. */
  readonly planned: number;
}

/** Predecessors first. */
function inOrder(activities: readonly ActivitySeed[]): ActivitySeed[] {
  const byId = new Map(activities.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const sorted: ActivitySeed[] = [];
  const visit = (a: ActivitySeed) => {
    if (seen.has(a.id)) return;
    seen.add(a.id);
    for (const link of a.predecessors) {
      const before = byId.get(link.activity);
      if (before) visit(before);
    }
    sorted.push(a);
  };
  activities.forEach(visit);
  return sorted;
}

interface Dates {
  readonly start: number;
  readonly finish: number;
}

/** Where the work would end if the days it is behind were added to its planned finish. */
function carried(a: ActivitySeed): number {
  const days = a.planned_finish_day - a.planned_start_day + 1;
  const planned = linearPlannedPpm(
    calendar,
    iso(a.planned_start_day),
    iso(a.planned_finish_day),
    iso(0),
  );
  const lag = lagMilliWorkingDays(planned, Math.round(a.progress_pct * 10_000), days);
  return diffDays(ANCHOR, carryForwardFinish(calendar, iso(a.planned_finish_day), lag));
}

function forecast(a: ActivitySeed, dates: ReadonlyMap<string, Dates>): Dates {
  if (a.actual_start_day !== null && a.actual_finish_day !== null) {
    return { start: a.actual_start_day, finish: a.actual_finish_day };
  }
  const links = a.predecessors.flatMap((link) => {
    const before = dates.get(link.activity);
    return before ? [{ ...link, before }] : [];
  });
  const earliest = (type: 'FS' | 'SS' | 'FF') =>
    links
      .filter((link) => link.type === type)
      .map((link) =>
        type === 'SS'
          ? link.before.start + link.lag_days
          : // Finish to start: the next day.
            link.before.finish + link.lag_days + (type === 'FS' ? 1 : 0),
      );
  if (a.actual_start_day !== null) {
    // Under way: what is left cannot end before tomorrow.
    return { start: a.actual_start_day, finish: Math.max(1, carried(a), ...earliest('FF')) };
  }
  const start = Math.max(a.planned_start_day, 1, ...earliest('FS'), ...earliest('SS'));
  const duration = a.planned_finish_day - a.planned_start_day;
  return { start, finish: Math.max(start + duration, ...earliest('FF')) };
}

export function schedule(activities: readonly ActivitySeed[], project: ProjectSeed): Activity[] {
  const order = inOrder(activities);
  const dates = new Map<string, Dates>();
  for (const a of order) dates.set(a.id, forecast(a, dates));

  const due = new Map(project.milestones.map((m) => [m.id, m.baseline_day]));
  const late = new Map<string, number>();
  for (const a of [...order].reverse()) {
    const own = Math.min(
      project.project.handover_day,
      a.milestone === null ? Infinity : (due.get(a.milestone) ?? Infinity),
    );
    const finish = Math.min(own, late.get(a.id) ?? Infinity);
    late.set(a.id, finish);
    const mine = dates.get(a.id);
    if (!mine) continue;
    const duration = mine.finish - mine.start;
    for (const link of a.predecessors) {
      const before = dates.get(link.activity);
      if (!before) continue;
      const allowed =
        link.type === 'FF'
          ? finish - link.lag_days
          : link.type === 'FS'
            ? finish - duration - link.lag_days - 1
            : finish - duration - link.lag_days + (before.finish - before.start);
      late.set(link.activity, Math.min(late.get(link.activity) ?? Infinity, allowed));
    }
  }

  const packages = new Map(project.work_packages.map((p) => [p.id, p.weight]));
  return activities.map((a) => {
    const at = dates.get(a.id) ?? { start: 0, finish: 0 };
    const float = a.actual_finish_day === null ? (late.get(a.id) ?? at.finish) - at.finish : null;
    return {
      ...a,
      ...at,
      float,
      critical: float !== null && float <= 0,
      share: ((packages.get(a.work_package) ?? 0) * a.weight_pct) / 100,
      planned: elapsed(a.planned_start_day, a.planned_finish_day, 0),
    };
  });
}

export interface Progress {
  /** Percent. */
  readonly planned: number;
  readonly actual: number;
}

/** Weighted progress today of any group of activities; `undefined` for an empty group. */
export function progressOf(activities: readonly Activity[]): Progress | undefined {
  let weight = 0;
  let planned = 0;
  let actual = 0;
  for (const a of activities) {
    weight += a.share;
    planned += a.share * a.planned;
    actual += (a.share * a.progress_pct) / 100;
  }
  if (weight === 0) return undefined;
  return { planned: (planned / weight) * 100, actual: (actual / weight) * 100 };
}

export interface CurveDay {
  readonly day: number;
  readonly planned: number;
  readonly actual: number | null;
  readonly forecast: number | null;
}

function actualShare(a: Activity, at: number): number {
  if (a.actual_start_day === null) return 0;
  const end = a.actual_finish_day ?? 0;
  return (a.progress_pct / 100) * elapsed(a.actual_start_day, end, at);
}

function forecastShare(a: Activity, at: number): number {
  const done = a.progress_pct / 100;
  if (done >= 1) return 1;
  if (at >= a.finish) return 1;
  const from = Math.max(1, a.start);
  return at < from ? done : done + (1 - done) * elapsed(from, a.finish, at);
}

/** The S-curve, weekly from the start to the last forecast finish, always with today. */
export function curve(activities: readonly Activity[], project: ProjectSeed): CurveDay[] {
  const start = project.project.start_day;
  const end = Math.max(project.project.handover_day, ...activities.map((a) => a.finish));
  const days = new Set<number>([0, end]);
  for (let day = 0; day >= start; day -= 7) days.add(day);
  for (let day = 7; day < end; day += 7) days.add(day);
  const sum = (share: (a: Activity) => number) =>
    Math.round(activities.reduce((total, a) => total + a.share * share(a), 0) * 100) / 100;
  return [...days]
    .sort((a, b) => a - b)
    .map((day) => ({
      day,
      planned: sum((a) => elapsed(a.planned_start_day, a.planned_finish_day, day)),
      actual: day <= 0 ? sum((a) => actualShare(a, day)) : null,
      forecast: day >= 0 ? sum((a) => forecastShare(a, day)) : null,
    }));
}

/** Columns of the floor matrix, each a group of trades. */
export const TRADE_GROUPS = {
  structure: ['enabling', 'piling', 'concrete'],
  waterproofing: ['waterproofing'],
  facade: ['facade'],
  masonry: ['masonry', 'plaster'],
  mechanical: ['plumbing', 'hvac'],
  electrical: ['electrical', 'elv'],
  fire_lifts: ['fire', 'lifts'],
  ceilings: ['ceilings'],
  finishes: ['tiling', 'joinery', 'painting'],
  external: ['external', 'commissioning'],
} as const;
export type TradeGroup = keyof typeof TRADE_GROUPS;
export const TRADE_GROUP_IDS = Object.keys(TRADE_GROUPS) as TradeGroup[];
export const groupOf = (trade: string): TradeGroup =>
  TRADE_GROUP_IDS.find((group) => (TRADE_GROUPS[group] as readonly string[]).includes(trade)) ??
  'external';

/** Top of the building first. */
export const FLOORS = [
  'RF', 'L10', 'L9', 'L8', 'L7', 'L6', 'L5', 'L4', 'L3', 'L2', 'L1', 'P1', 'GF', 'B1', 'ALL',
] as const;

export function matrix(activities: readonly Activity[]) {
  return FLOORS.map((floor) => ({
    floor,
    cells: TRADE_GROUP_IDS.map((group) => ({
      group,
      progress: progressOf(
        activities.filter((a) => a.floor === floor && groupOf(a.trade) === group),
      ),
    })),
  }));
}

/** What is under way or starts within the next `days` days. */
export function lookAhead(activities: readonly Activity[], days = 21): Activity[] {
  return activities
    .filter((a) => a.actual_finish_day === null && a.start <= days)
    .sort((a, b) => a.start - b.start || a.finish - b.finish);
}
