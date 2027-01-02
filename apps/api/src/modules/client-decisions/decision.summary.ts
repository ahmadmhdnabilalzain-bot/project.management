/** The figures of the log, counted from the decisions one company may see. */
import { DECISION_CATEGORIES, type DecisionSummary } from '@pm/contracts';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { WorkingCalendar } from '../../platform/calendar/working-calendar.js';
import { daysLate, declaredSlipDays } from './decision.mapper.js';
import type { Decision } from './decision.model.js';

export const SOON_DAYS = 7;
export const RECENTLY_DECIDED_DAYS = 30;

export interface Moment {
  readonly calendar: WorkingCalendar;
  readonly now: Date;
}

/** Decided on a day this recent counts as recent. */
export const recentlySince = (now: Date): Date =>
  new Date(now.getTime() - RECENTLY_DECIDED_DAYS * 24 * 60 * 60 * 1000);

/** `decisions` are the undecided sent ones, and those decided late since `recentlySince`. */
export function summarise(decisions: readonly Decision[], at: Moment): DecisionSummary {
  const undecided = decisions.filter(
    (decision) => decision.status === 'open' || decision.status === 'returned',
  );
  const measured = undecided.map((decision) => ({ decision, late: daysLate(decision, at) }));
  const today = dubaiDateOf(at.now);
  const horizon = addDays(today, SOON_DAYS);
  return {
    open: measured.length,
    overdue: measured.filter(({ late }) => late > 0).length,
    dueNext7Days: measured.filter(
      ({ decision }) => decision.dueOn >= today && decision.dueOn <= horizon,
    ).length,
    byCategory: DECISION_CATEGORIES.map((category) => {
      const inIt = measured.filter(({ decision }) => decision.category === category);
      return { category, open: inIt.length, overdue: inIt.filter(({ late }) => late > 0).length };
    }).filter((entry) => entry.open > 0),
    maxDeclaredSlipDays: Math.max(
      0,
      ...measured.map(({ decision, late }) => declaredSlipDays(decision, late)),
    ),
    oldestOverdueDays: Math.max(0, ...measured.map(({ late }) => late)),
    decidedLateLast30Days: decisions.filter((decision) => decision.status === 'decided').length,
  };
}
