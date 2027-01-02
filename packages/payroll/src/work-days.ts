import { dateOfDayNumber, dayNumber, type IsoDate, MINUTES_PER_DAY, uaeMinute } from './dates.js';
import { assertWhole } from './errors.js';

export interface ClockEvent {
  readonly direction: 'in' | 'out';
  /** ISO instant. */
  readonly at: string;
  /** An unverified event never counts (spec 06 R-51). */
  readonly verified: boolean;
}

/** Minutes after the midnight that starts the day; a night shift runs past 1440. */
export interface Segment {
  readonly start: number;
  readonly end: number;
}

export type DayMark =
  'in_without_out' | 'out_without_in' | 'shift_too_long' | 'unverified_event' | 'break_assumed';

/** Marks that stop a day from being paid until a person has confirmed or corrected it. */
const BLOCKING_MARKS: ReadonlySet<DayMark> = new Set([
  'in_without_out',
  'out_without_in',
  'shift_too_long',
  'unverified_event',
]);

export interface WorkDay {
  readonly date: IsoDate;
  readonly segments: readonly Segment[];
  readonly workedMinutes: number;
  readonly marks: readonly DayMark[];
  readonly needsReview: boolean;
}

export interface WorkDaySettings {
  /** A pair of events further apart than this counts no time. */
  readonly longestShiftMinutes: number;
  /** A stretch longer than this has the unpaid break taken off. */
  readonly breakAfterMinutes: number;
  /** Zero when the company's breaks are always clocked. */
  readonly unpaidBreakMinutes: number;
}

interface Draft {
  segments: Segment[];
  marks: Set<DayMark>;
}

/** The stretch without the break that was not clocked. */
function withoutBreak(segment: Segment, settings: WorkDaySettings): Segment[] {
  const breakStart = segment.start + settings.breakAfterMinutes;
  if (settings.unpaidBreakMinutes === 0 || segment.end <= breakStart) return [segment];
  const resume = Math.min(segment.end, breakStart + settings.unpaidBreakMinutes);
  const parts = [{ start: segment.start, end: breakStart }];
  if (resume < segment.end) parts.push({ start: resume, end: segment.end });
  return parts;
}

/** Books one `in` and its `out` on the day of the `in`. */
function addPair(draft: Draft, inAt: number, outAt: number, settings: WorkDaySettings): void {
  if (outAt - inAt > settings.longestShiftMinutes) {
    draft.marks.add('shift_too_long');
    return;
  }
  const midnight = Math.floor(inAt / MINUTES_PER_DAY) * MINUTES_PER_DAY;
  const pair = { start: inAt - midnight, end: outAt - midnight };
  const parts = withoutBreak(pair, settings);
  if (parts.length > 1 || parts[0]?.end !== pair.end) draft.marks.add('break_assumed');
  draft.segments.push(...parts);
}

/**
 * Turns one worker's events into days (design §3). A pair belongs to the UAE date of its `in`.
 * Pass events from a day before to a day after the period and keep the days of the period.
 */
export function buildWorkDays(events: readonly ClockEvent[], settings: WorkDaySettings): WorkDay[] {
  assertWhole(settings.longestShiftMinutes, 'longestShiftMinutes');
  assertWhole(settings.breakAfterMinutes, 'breakAfterMinutes');
  assertWhole(settings.unpaidBreakMinutes, 'unpaidBreakMinutes');
  const drafts = new Map<number, Draft>();
  const draftFor = (minute: number): Draft => {
    const day = Math.floor(minute / MINUTES_PER_DAY);
    const draft = drafts.get(day) ?? { segments: [], marks: new Set<DayMark>() };
    drafts.set(day, draft);
    return draft;
  };

  let openedAt: number | undefined;
  const ordered = events
    .map((event) => ({ ...event, minute: uaeMinute(event.at) }))
    .sort((a, b) => a.minute - b.minute);

  for (const { direction, minute, verified } of ordered) {
    if (!verified) {
      draftFor(openedAt ?? minute).marks.add('unverified_event');
    } else if (direction === 'in') {
      if (openedAt !== undefined) draftFor(openedAt).marks.add('in_without_out');
      openedAt = minute;
    } else if (openedAt === undefined) {
      draftFor(minute).marks.add('out_without_in');
    } else {
      addPair(draftFor(openedAt), openedAt, minute, settings);
      openedAt = undefined;
    }
  }
  if (openedAt !== undefined) draftFor(openedAt).marks.add('in_without_out');

  return [...drafts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([day, draft]) => toWorkDay(dateOfDayNumber(day), draft.segments, [...draft.marks]));
}

export function toWorkDay(
  date: IsoDate,
  segments: readonly Segment[],
  marks: readonly DayMark[] = [],
): WorkDay {
  dayNumber(date);
  return {
    date,
    segments,
    workedMinutes: segments.reduce((total, { start, end }) => total + (end - start), 0),
    marks,
    needsReview: marks.some((mark) => BLOCKING_MARKS.has(mark)),
  };
}
