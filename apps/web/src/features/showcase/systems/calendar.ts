/**
 * The data counts days from the day the demo is opened, so any of them can fall on a Saturday, a
 * Sunday or 1 January. Nothing is submitted, reviewed, stamped or due on such a day: what has
 * happened moves back to the last day worked, what is still to come moves on to the next one.
 */
import { dayFrom } from '../seed';
import { workingDayFrom, workingDayUpTo } from '../working-days';
import type { Revision, SpecifiedSystem, Submission } from './data';

type Move = typeof workingDayFrom;

export function onWorkingDays(
  systems: readonly SpecifiedSystem[],
  today: string,
): SpecifiedSystem[] {
  const moved = (day: number, move: Move) => {
    const to = move(day, today, false);
    return { day: to, date: dayFrom(today, to) };
  };

  const revision = (row: Revision): Revision => {
    const submitted = moved(row.submitted_day, workingDayUpTo);
    const due = moved(row.review_due_day, workingDayFrom);
    const reviewed = row.reviewed_day === null ? null : moved(row.reviewed_day, workingDayUpTo);
    const stamped = row.stamped_day === null ? null : moved(row.stamped_day, workingDayUpTo);
    const resubmit =
      row.resubmission_due_day === null ? null : moved(row.resubmission_due_day, workingDayFrom);
    return {
      ...row,
      submitted_day: submitted.day,
      submitted_date: submitted.date,
      review_due_day: due.day,
      review_due_date: due.date,
      reviewed_day: reviewed?.day ?? null,
      reviewed_date: reviewed?.date,
      stamped_day: stamped?.day ?? null,
      stamped_date: stamped?.date,
      resubmission_due_day: resubmit?.day ?? null,
      resubmission_due_date: resubmit?.date,
      deviation: row.deviation && {
        ...row.deviation,
        ...raised(row.deviation.raised_day),
      },
    };
  };

  const raised = (day: number) => {
    const to = moved(day, workingDayUpTo);
    return { raised_day: to.day, raised_date: to.date };
  };

  const submission = (row: Submission): Submission => {
    const onSite = moved(row.required_on_site_day, workingDayFrom);
    return {
      ...row,
      required_on_site_day: onSite.day,
      required_on_site_date: onSite.date,
      revisions: row.revisions.map(revision),
    };
  };

  return systems.map((system) => {
    const needed =
      system.needed_by_day === null ? null : moved(system.needed_by_day, workingDayFrom);
    return {
      ...system,
      needed_by_day: needed?.day ?? null,
      needed_by_date: needed?.date,
      submissions: system.submissions.map(submission),
    };
  });
}
