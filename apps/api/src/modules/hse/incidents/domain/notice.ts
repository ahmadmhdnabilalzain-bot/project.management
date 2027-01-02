/**
 * When the limits of a rule compute, and what a notice shows (design `04-hse-incidents.md` §3.6).
 * Pure: the calendar and the time are given. Nothing here calls a deadline missed.
 */
import type { NoticeDisplayState, NoticeStatus } from '@pm/contracts';
import type { Deadline, IncidentClock } from '@pm/rules';
import type { WorkingCalendar } from '../../../../platform/calendar/index.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The last part of the interval in which a notice shows as due soon. */
const DUE_SOON_SHARE = 0.2;

/** `null` for a unit no incident limit is written in: it is then shown without a time. */
export function computedDueAt(
  triggerAt: Date,
  { amount, unit }: Pick<Deadline, 'amount' | 'unit'>,
  calendar: Pick<WorkingCalendar, 'addWorkingDaysToInstant'>,
): Date | null {
  switch (unit) {
    case 'hours':
      return new Date(triggerAt.getTime() + amount * HOUR);
    case 'calendar_days':
      // The UAE has no daylight saving time, so a calendar day is always 24 hours.
      return new Date(triggerAt.getTime() + amount * DAY);
    case 'working_days':
      return calendar.addWorkingDaysToInstant(triggerAt, amount);
    case 'months':
    case 'years':
      return null;
  }
}

export interface PlannedNotice {
  readonly ruleKey: string;
  /** 0 is the call to make at once; 1 and up are the written times, in the order of the rule. */
  readonly step: number;
  readonly packId: string;
  readonly packVersion: string;
  readonly sourceTitle: string;
  readonly sourceUrl: string;
  readonly mark: 'official_source_named' | 'unverified';
  readonly recipients: string[];
  readonly durationAmount: number | null;
  readonly durationUnit: string | null;
  readonly dueAt: Date | null;
  readonly calendarConfirmed: boolean;
}

export function plannedNotices(
  clocks: readonly IncidentClock[],
  triggerAt: Date,
  calendar: Pick<WorkingCalendar, 'addWorkingDaysToInstant'>,
): PlannedNotice[] {
  return clocks.flatMap(({ ruleKey, pack, source, entry }) => {
    const rule = {
      ruleKey,
      packId: pack.id,
      packVersion: pack.version,
      sourceTitle: source.title,
      sourceUrl: source.url,
      mark:
        entry.mark === 'unverified' ? ('unverified' as const) : ('official_source_named' as const),
      recipients: [...entry.to],
    };
    const atOnce = entry.immediately
      ? [
          {
            ...rule,
            step: 0,
            durationAmount: null,
            durationUnit: null,
            dueAt: null,
            calendarConfirmed: true,
          },
        ]
      : [];
    const written = entry.deadlines.map((deadline, index) => ({
      ...rule,
      step: index + 1,
      durationAmount: deadline.amount,
      durationUnit: deadline.unit,
      dueAt: computedDueAt(triggerAt, deadline, calendar),
      // Which days an authority works is not confirmed for any of them (design §2.2).
      calendarConfirmed: deadline.unit !== 'working_days',
    }));
    return [...atOnce, ...written];
  });
}

export function displayState(
  notice: { readonly status: NoticeStatus; readonly triggerAt: Date; readonly dueAt: Date | null },
  now: Date,
): NoticeDisplayState {
  const { status, triggerAt, dueAt } = notice;
  if (status !== 'pending') return status;
  if (dueAt === null) return 'call_now';
  const left = dueAt.getTime() - now.getTime();
  if (left < 0) return 'computed_deadline_passed';
  return left <= (dueAt.getTime() - triggerAt.getTime()) * DUE_SOON_SHARE ? 'due_soon' : 'upcoming';
}
