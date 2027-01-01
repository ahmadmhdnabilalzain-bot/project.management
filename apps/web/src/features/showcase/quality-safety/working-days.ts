/**
 * The data counts days from today, so on another weekday an event would land on a day off. It is
 * moved when it is read: the site works Monday to Saturday, the consultants Monday to Friday, and
 * nothing happens on 1 January.
 */
import { isDayOff as isRest, workingDayFrom, workingDayUpTo } from '../working-days';
import type { Ncr, Permit, Pour, SafetyRecords, ToolboxTalk } from './types';
import type { Quality, Safety } from './records';

export type WorkWeek = 'site' | 'office';

export const isDayOff = (date: string, week: WorkWeek): boolean => isRest(date, week === 'site');

/**
 * The nearest working day, looking back (`-1`) for what happened and on (`1`) for what is planned.
 * Today's own events move on, as everywhere in the showcase.
 */
export function workingDay(day: number, today: string, week: WorkWeek, towards: -1 | 1): number {
  const move = day === 0 || towards === 1 ? workingDayFrom : workingDayUpTo;
  return move(day, today, week === 'site');
}

/** A day that is past stays past, a day to come stays to come. */
const shift = (day: number, today: string, week: WorkWeek = 'site'): number =>
  workingDay(day, today, week, day >= 0 ? 1 : -1);

type Inspections = readonly {
  readonly status: string;
  readonly requested_day: number;
  readonly scheduled_day: number | null;
}[];

export function inspectionsOnWorkingDays<T extends Inspections[number]>(
  inspections: readonly T[],
  today: string,
): T[] {
  return inspections.map((each) => {
    const isDone = each.status === 'inspected' || each.status === 'closed';
    const slot =
      each.scheduled_day === null
        ? null
        : workingDay(each.scheduled_day, today, 'office', isDone ? -1 : 1);
    let asked = shift(each.requested_day, today);
    // At least a day's notice before the slot.
    if (slot !== null && asked >= slot) asked = workingDay(slot - 1, today, 'site', -1);
    return { ...each, requested_day: asked, scheduled_day: slot };
  });
}

export function qualityOnWorkingDays(quality: Quality, today: string): Quality {
  const pours = quality.register.pours.map((pour: Pour) => ({
    ...pour,
    cast_day: shift(pour.cast_day, today),
  }));
  const ncrs = quality.ncrs.map((ncr: Ncr) => {
    // A cube report is raised on the day the 28-day result is read, or the next one worked.
    const pour = pours.find((each) => each.ncr === ncr.id);
    const raised = pour
      ? workingDay(pour.cast_day + 28, today, 'office', 1)
      : shift(ncr.raised_day, today, 'office');
    return {
      ...ncr,
      raised_day: raised,
      due_day: shift(ncr.due_day, today),
      closed_day: ncr.closed_day === null ? null : shift(ncr.closed_day, today, 'office'),
    };
  });
  const snags = quality.register.snags.map((snag) => ({
    ...snag,
    logged_day: shift(snag.logged_day, today),
    due_day: shift(snag.due_day, today),
  }));
  return { ...quality, ncrs, register: { ...quality.register, pours, snags } };
}

/** Who is on site of each company, as the people area counts them. */
export const PRESENT_ON_SITE: Readonly<Record<string, number>> = {
  'gc-ironbark': 59,
  'mep-palmcool': 26,
};

/** Talks moved onto one day share the people who are there, so no day counts anyone twice. */
function talksOnWorkingDays(talks: readonly ToolboxTalk[], today: string): ToolboxTalk[] {
  const moved = talks.map((talk) => ({ ...talk, day: shift(talk.day, today) }));
  return moved.map((talk) => {
    const together = moved.filter(
      (each) => each.day === talk.day && each.company === talk.company,
    ).length;
    const share = Math.floor((PRESENT_ON_SITE[talk.company] ?? talk.attendees) / together);
    return { ...talk, attendees: Math.min(talk.attendees, share) };
  });
}

export function safetyOnWorkingDays(safety: Safety, today: string): Safety {
  const permits = safety.permits.map((permit: Permit) => ({
    ...permit,
    start_day: workingDay(permit.start_day, today, 'site', permit.status === 'requested' ? 1 : -1),
  }));
  const talks = talksOnWorkingDays(safety.toolbox_talks, today);
  const observations = safety.observations.map((each) => ({
    ...each,
    raised_day: shift(each.raised_day, today),
    due_day: shift(each.due_day, today),
  }));
  const incidents = safety.incidents.map((each) => ({
    ...each,
    day: shift(each.day, today),
    actions: each.actions.map((action) => ({
      ...action,
      due_day: shift(action.due_day, today),
      done_day: action.done_day === null ? null : shift(action.done_day, today),
    })),
  }));
  const records: SafetyRecords = safety.records;
  return {
    records,
    hazards: safety.hazards,
    controls: safety.controls,
    permits,
    toolbox_talks: talks,
    observations,
    incidents,
  };
}
