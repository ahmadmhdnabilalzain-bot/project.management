/**
 * The delay alerts of the progress module (design §4.2) and the countdown to handover (§4.4): pure
 * functions of stored facts and a date that the caller decides (the day in Dubai). They hold dates
 * and day counts only, never money.
 */
import { countWorkingDays, type WorkCalendar } from './calendar.js';
import { addDays, diffDays, type IsoDate } from './dates.js';
import { PPM_FULL } from './leaf-methods.js';
import { adherenceBand } from './reporting.js';
import { isFloatConsumed, lagMilliWorkingDays } from './schedule.js';
import type { WorkingDayCount } from './working-day-index.js';

export const ALERT_RULES = [
  'activity.start_late',
  'activity.finish_late',
  'activity.float_consumed',
  'milestone.at_risk',
  'milestone.missed',
  'project.behind',
] as const;
export type AlertRule = (typeof ALERT_RULES)[number];

export const ALERT_SEVERITIES = ['watch', 'at_risk', 'missed'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

/** A start is late once more working days than this have passed without any progress. */
export const START_GRACE_WORKING_DAYS = 1;
/** After this many further working days a late start is at risk. */
export const START_ESCALATION_WORKING_DAYS = 3;
/** An alert clears after this many days in a row on which its condition was found gone. */
export const CLEAN_DAYS_TO_CLEAR = 2;

export interface AlertFacts {
  readonly plannedDate?: IsoDate;
  readonly forecastDate?: IsoDate;
  readonly workingDaysLate?: number;
}

export interface AlertCondition {
  readonly rule: AlertRule;
  readonly severity: AlertSeverity;
  /** The leaf, milestone or project the alert is about. */
  readonly subjectId: string;
  readonly facts: AlertFacts;
}

export interface LeafFacts {
  readonly id: string;
  /** `null` for a leaf that is planned by a curve only, or not at all. */
  readonly plannedStart: IsoDate | null;
  readonly plannedFinish: IsoDate | null;
  /** The effective claimed value (design §4.1). */
  readonly actualPpm: number;
  readonly plannedPpm: number;
  readonly totalFloatDays: number | null;
}

/** Working days after `from` up to and including `to`. */
const workingDaysSince = (calendar: WorkCalendar, from: IsoDate, to: IsoDate): number =>
  to <= from ? 0 : countWorkingDays(calendar, addDays(from, 1), to);

/** Working days after `from` up to and including `to`, from a count made once for many leaves. */
const workingDaysAfter = (count: WorkingDayCount, from: IsoDate, to: IsoDate): number =>
  to <= from ? 0 : count(addDays(from, 1), to);

function startLate(leaf: LeafFacts, today: IsoDate, count: WorkingDayCount): AlertCondition[] {
  if (leaf.plannedStart === null || leaf.actualPpm > 0) return [];
  const late = workingDaysAfter(count, leaf.plannedStart, today);
  if (late <= START_GRACE_WORKING_DAYS) return [];
  const escalated = late > START_GRACE_WORKING_DAYS + START_ESCALATION_WORKING_DAYS;
  return [
    {
      rule: 'activity.start_late',
      severity: escalated ? 'at_risk' : 'watch',
      subjectId: leaf.id,
      facts: { plannedDate: leaf.plannedStart, workingDaysLate: late },
    },
  ];
}

function finishLate(leaf: LeafFacts, today: IsoDate, count: WorkingDayCount): AlertCondition[] {
  const { plannedFinish } = leaf;
  if (plannedFinish === null || plannedFinish >= today || leaf.actualPpm >= PPM_FULL) return [];
  const workingDaysLate = workingDaysAfter(count, plannedFinish, today);
  return [
    {
      rule: 'activity.finish_late',
      severity: 'missed',
      subjectId: leaf.id,
      facts: { plannedDate: plannedFinish, workingDaysLate },
    },
  ];
}

function floatConsumed(leaf: LeafFacts, count: WorkingDayCount): AlertCondition[] {
  const { plannedStart, plannedFinish } = leaf;
  if (plannedStart === null || plannedFinish === null) return [];
  const days = count(plannedStart, plannedFinish);
  const lag = lagMilliWorkingDays(leaf.plannedPpm, leaf.actualPpm, days);
  // A leaf that is not behind has consumed nothing, whatever float it was given.
  if (lag === 0 || isFloatConsumed(lag, leaf.totalFloatDays) !== true) return [];
  return [
    {
      rule: 'activity.float_consumed',
      severity: 'at_risk',
      subjectId: leaf.id,
      facts: { plannedDate: plannedFinish, workingDaysLate: Math.ceil(lag / 1000) },
    },
  ];
}

export function leafConditions(
  leaf: LeafFacts,
  today: IsoDate,
  count: WorkingDayCount,
): AlertCondition[] {
  return [
    ...startLate(leaf, today, count),
    ...finishLate(leaf, today, count),
    ...floatConsumed(leaf, count),
  ];
}

export interface MilestoneFacts {
  readonly id: string;
  readonly plannedDate: IsoDate;
  readonly forecastDate: IsoDate | null;
  readonly certified: boolean;
}

export function milestoneConditions(milestone: MilestoneFacts, today: IsoDate): AlertCondition[] {
  const { id, plannedDate, forecastDate, certified } = milestone;
  if (certified) return [];
  if (plannedDate < today) {
    return [
      { rule: 'milestone.missed', severity: 'missed', subjectId: id, facts: { plannedDate } },
    ];
  }
  if (forecastDate === null || forecastDate <= plannedDate) return [];
  return [
    {
      rule: 'milestone.at_risk',
      severity: 'at_risk',
      subjectId: id,
      facts: { plannedDate, forecastDate },
    },
  ];
}

/** `varianceInBp` is actual minus planned of the whole project; `null` when it has no plan. */
export function projectConditions(
  projectId: string,
  varianceInBp: number | null,
): AlertCondition[] {
  if (varianceInBp === null || adherenceBand(varianceInBp) !== 'late') return [];
  return [{ rule: 'project.behind', severity: 'at_risk', subjectId: projectId, facts: {} }];
}

export interface OpenAlert {
  readonly id: string;
  readonly rule: AlertRule;
  readonly subjectId: string;
  readonly severity: AlertSeverity;
  readonly clearStreak: number;
  /** The last day that counted towards `clearStreak`. */
  readonly lastCleanOn: IsoDate | null;
}

export type AlertStep =
  | { readonly kind: 'raise'; readonly condition: AlertCondition }
  | {
      readonly kind: 'keep' | 'escalate';
      readonly alert: OpenAlert;
      readonly condition: AlertCondition;
    }
  | { readonly kind: 'quiet' | 'clear'; readonly alert: OpenAlert };

const keyOf = (item: { readonly rule: string; readonly subjectId: string }): string =>
  `${item.rule}|${item.subjectId}`;

/**
 * What one evaluation does to the open alerts: one alert per rule and subject, told again only when
 * its severity gets worse, cleared after {@link CLEAN_DAYS_TO_CLEAR} clean days. A second evaluation on
 * the same day counts for nothing, so evaluating after every event cannot clear an alert early.
 */
export function advanceAlerts(
  open: readonly OpenAlert[],
  conditions: readonly AlertCondition[],
  today: IsoDate,
): AlertStep[] {
  const current = new Map(conditions.map((condition) => [keyOf(condition), condition]));
  const known = new Set(open.map(keyOf));
  const existing = open.flatMap((alert): AlertStep[] => {
    const condition = current.get(keyOf(alert));
    if (condition === undefined) {
      if (alert.lastCleanOn === today) return [];
      const done = alert.clearStreak + 1 >= CLEAN_DAYS_TO_CLEAR;
      return [{ kind: done ? 'clear' : 'quiet', alert }];
    }
    // Only a worse state is told again; a milder one is only stored.
    const worse =
      ALERT_SEVERITIES.indexOf(condition.severity) > ALERT_SEVERITIES.indexOf(alert.severity);
    const kind = worse ? 'escalate' : 'keep';
    return [{ kind, alert, condition }];
  });
  const raised = conditions
    .filter((condition) => !known.has(keyOf(condition)))
    .map((condition): AlertStep => ({ kind: 'raise', condition }));
  return [...existing, ...raised];
}

/** Days from `today` to the planned date; negative once it is overdue. */
export function countdown(
  today: IsoDate,
  plannedDate: IsoDate,
  calendar: WorkCalendar,
): { calendarDays: number; workingDays: number } {
  const working =
    plannedDate >= today
      ? workingDaysSince(calendar, today, plannedDate)
      : -workingDaysSince(calendar, plannedDate, today);
  return { calendarDays: diffDays(today, plannedDate), workingDays: working };
}
