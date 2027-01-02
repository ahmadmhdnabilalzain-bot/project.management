/** Where bars and links stand on the time axis. Pure; all positions are percentages of the span. */
import type { Programme, ProgrammeActivity, ProgrammeLink } from '@pm/contracts';

const DAY_MS = 86_400_000;

const dayOf = (date: string): number => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const dateOf = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

export const shiftDays = (date: string, days: number): string => dateOf(dayOf(date) + days);

export interface Span {
  readonly first: number;
  readonly days: number;
}

/** From the earliest start to the latest finish shown, with room for a milestone at each end. */
export function spanOf(programme: Programme): Span {
  const starts = [programme.projectStart, ...programme.activities.map((a) => a.earlyStart)];
  const finishes = [
    programme.projectStart,
    ...programme.activities.flatMap((a) => [a.earlyFinish, a.lateFinish ?? a.earlyFinish]),
  ];
  const first = Math.min(...starts.map(dayOf)) - 1;
  const last = Math.max(...finishes.map(dayOf)) + 1;
  return { first, days: last - first + 1 };
}

export interface Bar {
  /** From the start of the axis, in percent. A day is drawn whole: finish includes it. */
  readonly start: number;
  readonly end: number;
}

export function barOf(activity: ProgrammeActivity, span: Span): Bar {
  const at = (day: number) => ((day - span.first) / span.days) * 100;
  const milestone = activity.kind !== 'task';
  // A milestone is a point: the beginning of its day, or the end of it.
  const start = dayOf(activity.earlyStart) + (activity.kind === 'finish_milestone' ? 1 : 0);
  return {
    start: at(start),
    end: at(milestone ? start : dayOf(activity.earlyFinish) + 1),
  };
}

export interface Tick {
  readonly date: string;
  readonly at: number;
}

const MAX_TICKS = 8;
/** A month's name takes about this much of the axis, in percent. */
const NAME_WIDTH = 12;

/**
 * The first day of months, thinned so that the labels do not run into each other, and the first
 * day of the axis for the month it opens in, where there is room for that name.
 */
export function monthTicks(span: Span): readonly Tick[] {
  const ticks: Tick[] = [];
  for (let day = span.first; day < span.first + span.days; day += 1) {
    const date = dateOf(day);
    if (date.endsWith('-01')) ticks.push({ date, at: ((day - span.first) / span.days) * 100 });
  }
  const every = Math.ceil(ticks.length / MAX_TICKS);
  const months = ticks.filter((_, index) => index % every === 0);
  const [next] = months;
  return next === undefined || next.at >= NAME_WIDTH
    ? [{ date: dateOf(span.first), at: 0 }, ...months]
    : months;
}

export interface LinkLine {
  readonly key: string;
  /** Rows counted from 0; positions in percent of the axis. */
  readonly from: { readonly row: number; readonly at: number };
  readonly to: { readonly row: number; readonly at: number };
  readonly critical: boolean;
}

/** A line per link whose two activities are both among the rows. */
export function linkLines(
  rows: readonly ProgrammeActivity[],
  links: readonly ProgrammeLink[],
  span: Span,
): readonly LinkLine[] {
  const placed = new Map(
    rows.map((activity, row) => [activity.id, { activity, row, bar: barOf(activity, span) }]),
  );
  return links.flatMap((link) => {
    const from = placed.get(link.predecessorId);
    const to = placed.get(link.successorId);
    if (from === undefined || to === undefined) return [];
    return [
      {
        key: `${link.predecessorId}/${link.successorId}/${link.type}`,
        from: { row: from.row, at: link.type.startsWith('F') ? from.bar.end : from.bar.start },
        to: { row: to.row, at: link.type.endsWith('F') ? to.bar.end : to.bar.start },
        critical: from.activity.critical && to.activity.critical,
      },
    ];
  });
}
