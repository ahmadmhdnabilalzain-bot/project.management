import { addDays, dayOfWeek, type IsoDate } from './dates.js';
import { inputInvalid } from './errors.js';
import { assertIntInRange, roundHalfUpDiv } from './int.js';
import { PPM_FULL } from './leaf-methods.js';
import { reportedBp, varianceBp } from './reporting.js';

/**
 * The weekly series of the S-curve (design §3.4, §3.7). A leaf is reduced to the weeks in which its
 * value changed, so what is stored per leaf depends on its own ledger only: never on the weights,
 * the baseline or today's date.
 */

const FRIDAY = 5;
const DAYS_PER_WEEK = 7;
/** Ten years of weeks, the limit of a weekly baseline file. */
export const SERIES_MAX_POINTS = 520;

/** The value a leaf holds from the week ending `weekEnding` until its next change. */
export interface WeekValue {
  readonly weekEnding: IsoDate;
  readonly ppm: number;
}

export interface ClaimRecord {
  readonly asOfDate: IsoDate;
  /** Order of recording. */
  readonly entrySeq: number;
  readonly ppm: number;
}

export interface DecisionRecord {
  /** The site date the consultant decided on. */
  readonly decidedOn: IsoDate;
  /** Order of deciding. */
  readonly decidedOrder: number;
  /** Date and order of the claim that was decided on. */
  readonly asOfDate: IsoDate;
  readonly entrySeq: number;
  readonly ppm: number;
}

export interface SeriesLeaf {
  /** Effective weight, from the active weight set. */
  readonly nano: number;
  readonly claimed: readonly WeekValue[];
  readonly certified: readonly WeekValue[];
  /**
   * Planned ppm on each of the series' dates, in their order; `null` when the locked baseline has
   * no plan for the leaf.
   */
  readonly planned: readonly number[] | null;
}

export interface SeriesPoint {
  readonly date: IsoDate;
  readonly certifiedBp: number | null;
  readonly claimedBp: number | null;
  readonly plannedBp: number | null;
  readonly svPoints: number | null;
}

/** The Friday on or after `date`: the last working day of the UAE week. */
export function weekEndingOf(date: IsoDate): IsoDate {
  return addDays(date, (FRIDAY - dayOfWeek(date) + DAYS_PER_WEEK) % DAYS_PER_WEEK);
}

/** The value on `date`: that of the claim with the latest date, then the latest record. */
export function claimedChanges(claims: readonly ClaimRecord[]): WeekValue[] {
  const ordered = [...claims].sort(
    (a, b) => a.asOfDate.localeCompare(b.asOfDate) || a.entrySeq - b.entrySeq,
  );
  return lastOfEachWeek(ordered.map(({ asOfDate, ppm }) => ({ date: asOfDate, ppm })));
}

/**
 * The certified figure as the overview showed it at the end of each week. Certification is an
 * event, so a later decision never rewrites an earlier week, and a decision on an older claim
 * never replaces the certified value of a newer one.
 */
export function certifiedChanges(decisions: readonly DecisionRecord[]): WeekValue[] {
  let held: { readonly asOfDate: IsoDate; readonly entrySeq: number } | undefined;
  const moves: { date: IsoDate; ppm: number }[] = [];
  for (const decision of [...decisions].sort((a, b) => a.decidedOrder - b.decidedOrder)) {
    const older =
      held !== undefined &&
      (decision.asOfDate < held.asOfDate ||
        (decision.asOfDate === held.asOfDate && decision.entrySeq < held.entrySeq));
    if (older) continue;
    held = decision;
    moves.push({ date: decision.decidedOn, ppm: decision.ppm });
  }
  return lastOfEachWeek(moves);
}

/** `dated` in date order. */
function lastOfEachWeek(dated: readonly { date: IsoDate; ppm: number }[]): WeekValue[] {
  const byWeek = new Map<IsoDate, number>();
  for (const { date, ppm } of dated) byWeek.set(weekEndingOf(date), ppm);
  return [...byWeek].map(([weekEnding, ppm]) => ({ weekEnding, ppm }));
}

/** Every week ending from `start` to the later of `end` and the data date, and the data date. */
export function seriesDates(range: {
  readonly start: IsoDate;
  readonly end: IsoDate;
  readonly dataDate: IsoDate;
}): IsoDate[] {
  const { start, end, dataDate } = range;
  const last = weekEndingOf(end > dataDate ? end : dataDate);
  const dates = new Set<IsoDate>([dataDate]);
  for (let date = weekEndingOf(start); date <= last; date = addDays(date, DAYS_PER_WEEK)) {
    dates.add(date);
  }
  // A series too long is cut at its far end: a date typed years ahead must not hide the history.
  const kept = [...dates].sort().slice(0, SERIES_MAX_POINTS);
  if (!kept.includes(dataDate)) kept[kept.length - 1] = dataDate;
  return kept;
}

/**
 * The points of one scope. Each layer is one exact numerator over the weights of the scope, rounded
 * once, as `rollUp` does. The numerator is at most 10^15, so a `number` holds it exactly. The plan
 * is given only where every weighted leaf has one; claimed and certified stop at the data date.
 */
export function rollSeries(
  leaves: readonly SeriesLeaf[],
  options: {
    /** Strictly increasing. */
    readonly dates: readonly IsoDate[];
    readonly dataDate: IsoDate;
    /** The scope's own weekly curve on the same dates, in the place of the leaves' plan (§3.7). */
    readonly scopePlanned?: readonly number[] | undefined;
  },
): SeriesPoint[] {
  const { dates, dataDate, scopePlanned } = options;
  if (dates.some((date, i) => date <= (dates[i - 1] ?? ''))) {
    throw inputInvalid('dates', 'must strictly increase');
  }
  const sums = weightedSums(leaves, dates);
  const ppmOf = (num: number): number => Number(roundHalfUpDiv(BigInt(num), BigInt(sums.wsub)));

  return dates.map((date, i) => {
    if (sums.wsub === 0) {
      return { date, certifiedBp: null, claimedBp: null, plannedBp: null, svPoints: null };
    }
    const own = scopePlanned?.[i] ?? null;
    const plannedPpm = own ?? (sums.unplanned ? null : ppmOf(sums.planned[i] ?? 0));
    const happened = date <= dataDate;
    const certifiedPpm = happened ? ppmOf(sums.certified[i] ?? 0) : null;
    return {
      date,
      certifiedBp: certifiedPpm === null ? null : reportedBp(certifiedPpm),
      claimedBp: happened ? reportedBp(ppmOf(sums.claimed[i] ?? 0)) : null,
      plannedBp: plannedPpm === null ? null : reportedBp(plannedPpm),
      svPoints:
        certifiedPpm === null || plannedPpm === null ? null : varianceBp(certifiedPpm, plannedPpm),
    };
  });
}

/**
 * The numerators of every date, summed leaf by leaf: one pass over each leaf's changes and values,
 * which keeps the roll of thousands of leaves over hundreds of weeks short.
 */
function weightedSums(leaves: readonly SeriesLeaf[], dates: readonly IsoDate[]) {
  const weeks = dates.map(weekEndingOf);
  const zeros = (): number[] => weeks.map(() => 0);
  const sums = {
    wsub: 0,
    unplanned: false,
    claimed: zeros(),
    certified: zeros(),
    planned: zeros(),
  };
  for (const leaf of leaves) {
    assertIntInRange(leaf.nano, 'nano', 0, Number.MAX_SAFE_INTEGER);
    sums.wsub += leaf.nano;
    addChanges(sums.claimed, weeks, leaf.nano, leaf.claimed);
    addChanges(sums.certified, weeks, leaf.nano, leaf.certified);
    if (leaf.planned === null) {
      // A leaf of no weight has no share in the plan, so it cannot make it incomplete.
      if (leaf.nano > 0) sums.unplanned = true;
      continue;
    }
    if (leaf.planned.length !== dates.length) {
      throw inputInvalid('planned', 'must hold one value for each date');
    }
    for (let i = 0; i < weeks.length; i += 1) {
      sums.planned[i] = (sums.planned[i] ?? 0) + leaf.nano * (leaf.planned[i] ?? 0);
    }
  }
  return sums;
}

function addChanges(
  into: number[],
  weeks: readonly IsoDate[],
  nano: number,
  changes: readonly WeekValue[],
): void {
  if (changes.length === 0) return;
  const valueOn = cursor(changes);
  for (let i = 0; i < weeks.length; i += 1) {
    into[i] = (into[i] ?? 0) + nano * valueOn(weeks[i] ?? '');
  }
}

/** Reads a leaf's changes for weeks asked in ascending order, in one pass over them. */
function cursor(changes: readonly WeekValue[]): (week: IsoDate) => number {
  let next = 0;
  let value = 0;
  return (week) => {
    for (
      let change = changes[next];
      change !== undefined && change.weekEnding <= week;
      change = changes[next]
    ) {
      assertIntInRange(change.ppm, 'ppm', 0, PPM_FULL);
      value = change.ppm;
      next += 1;
    }
    return value;
  };
}
