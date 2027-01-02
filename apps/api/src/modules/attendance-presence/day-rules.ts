import type { CivilDate } from '../../platform/calendar/index.js';
import type { Assurance } from '../attendance-events/index.js';

/**
 * Who is on site, late or absent (design `docs/design/06-site-attendance.md` section 9). Pure: the
 * caller passes the swipes and the instant. Only a verified swipe counts; an unconfirmed arrival is
 * shown, never counted.
 */

/** Product defaults, not legal values (design AQ-9). One shift a project in release 1. */
export const DAY_RULES = {
  shiftStartMinutes: 7 * 60,
  lateGraceMinutes: 15,
  absentAfterMinutes: 2 * 60,
  maxShiftHours: 16,
  /**
   * How long the emergency list keeps somebody whose exit was never recorded. Past a shift they are
   * marked; they never drop off because the shift ended.
   */
  musterKeepDays: 7,
  /** How far ahead of the server a verified swipe may be dated: the ingest's skew limit. */
  clockAheadMinutes: 5,
  /** A gate heard from longer ago than this is silent: the muster may miss people (design 06). */
  gateSilentAfterMinutes: 15,
} as const;

const MINUTE = 60_000;
export const LOOKBACK_MILLISECONDS = DAY_RULES.maxShiftHours * 60 * MINUTE;
export const MUSTER_LOOKBACK_MILLISECONDS = DAY_RULES.musterKeepDays * 24 * 60 * MINUTE;

/** True when the arrival is older than the longest shift: an exit should have been recorded. */
export function hasNoExitRecorded(arrival: Date, now: Date): boolean {
  return now.getTime() - arrival.getTime() > LOOKBACK_MILLISECONDS;
}

export interface SwipeFact {
  readonly eventId: string;
  /** One value per person: the worker, or the reference of a device that names nobody. */
  readonly personKey: string;
  readonly direction: 'in' | 'out';
  readonly time: Date;
  /** `verified` counts. `unverified` waits for a person; a refused swipe is not passed in. */
  readonly state: 'verified' | 'unverified';
  readonly assurance: Assurance | null;
}

/** True when nothing was received from a gate for longer than the limit, or ever. */
export function gateIsSilent(lastReceivedAt: Date | null, now: Date): boolean {
  const limit = DAY_RULES.gateSilentAfterMinutes * MINUTE;
  return lastReceivedAt === null || now.getTime() - lastReceivedAt.getTime() > limit;
}

export interface DayWindow {
  readonly day: CivilDate;
  readonly start: Date;
  readonly end: Date;
  /** A first arrival after this is late. */
  readonly lateAfter: Date;
  /** From this instant a person who has not arrived is absent. */
  readonly absentAt: Date;
}

/** The UAE calendar day and its two limits. UAE time is UTC+4 with no summer time. */
export function dayWindow(day: CivilDate): DayWindow {
  const start = new Date(`${day}T00:00:00+04:00`);
  const after = (minutes: number) => new Date(start.getTime() + minutes * MINUTE);
  return {
    day,
    start,
    end: after(24 * 60),
    lateAfter: after(DAY_RULES.shiftStartMinutes + DAY_RULES.lateGraceMinutes),
    absentAt: after(DAY_RULES.shiftStartMinutes + DAY_RULES.absentAfterMinutes),
  };
}

const inOrder = (a: SwipeFact, b: SwipeFact) =>
  a.time.getTime() - b.time.getTime() || a.eventId.localeCompare(b.eventId);

/** Each person's swipes, oldest first. */
function byPerson<Swipe extends SwipeFact>(swipes: readonly Swipe[]): Map<string, Swipe[]> {
  const people = new Map<string, Swipe[]>();
  for (const swipe of [...swipes].sort(inOrder)) {
    const own = people.get(swipe.personKey);
    if (own === undefined) people.set(swipe.personKey, [swipe]);
    else own.push(swipe);
  }
  return people;
}

const lastVerified = <Swipe extends SwipeFact>(own: readonly Swipe[]) =>
  own.findLast((swipe) => swipe.state === 'verified');

/** Whether the person was inside at that instant: their last verified swipe of one shift is `in`. */
function insideAt(own: readonly SwipeFact[], instant: Date): boolean {
  const earliest = instant.getTime() - LOOKBACK_MILLISECONDS;
  const last = lastVerified(
    own.filter((swipe) => swipe.time.getTime() >= earliest && swipe.time <= instant),
  );
  return last?.direction === 'in';
}

export interface Muster<Swipe extends SwipeFact> {
  /** The device knew who it was. The only list that is counted. */
  readonly accountedFor: Swipe[];
  /** A card, an unattended code or a hand entry: it proves no identity. */
  readonly lowAssurance: Swipe[];
  /** An arrival nobody has confirmed. An evacuation list must not leave them out. */
  readonly unconfirmed: Swipe[];
}

const KNOWS_WHO: ReadonlySet<Assurance | null> = new Set(['device_verified', 'attended_qr']);

/** The evacuation list at `now`: one swipe a person, the arrival that puts them on it. */
export function musterOf<Swipe extends SwipeFact>(
  swipes: readonly Swipe[],
  now: Date,
  lookback: number = LOOKBACK_MILLISECONDS,
): Muster<Swipe> {
  const earliest = now.getTime() - lookback;
  const latest = now.getTime() + DAY_RULES.clockAheadMinutes * MINUTE;
  const recent = swipes.filter(
    (swipe) =>
      swipe.time.getTime() >= earliest &&
      // A waiting arrival stays whatever its time says. Nothing else dated ahead is believed.
      ((swipe.state === 'unverified' && swipe.direction === 'in') ||
        swipe.time.getTime() <= latest),
  );
  const muster: Muster<Swipe> = { accountedFor: [], lowAssurance: [], unconfirmed: [] };
  for (const own of byPerson(recent).values()) {
    const last = lastVerified(own);
    // A waiting departure never takes anyone off an evacuation list, so only arrivals are looked at.
    const waiting = own.findLast(
      (swipe) => swipe.state === 'unverified' && swipe.direction === 'in',
    );
    const isNewerArrival =
      waiting !== undefined && (last === undefined || inOrder(last, waiting) < 0);
    // A kept arrival with no exit says less than a waiting one that came after its shift.
    const isOutdated = last !== undefined && isNewerArrival && hasNoExitRecorded(last.time, now);
    if (last?.direction === 'in' && !isOutdated) {
      (KNOWS_WHO.has(last.assurance) ? muster.accountedFor : muster.lowAssurance).push(last);
    } else if (isNewerArrival) {
      muster.unconfirmed.push(waiting);
    }
  }
  return muster;
}

const arrivalOn = (swipe: SwipeFact, { start, end }: DayWindow) =>
  swipe.direction === 'in' && swipe.time >= start && swipe.time < end;

/**
 * The first verified arrival of each person who was late. Someone carried over from a night shift
 * is not late for coming back from a break: inside at midnight, and the first swipe of the day is
 * the way out. Without that `out`, being inside at midnight is an exit nobody swiped.
 */
export function lateArrivals<Swipe extends SwipeFact>(
  swipes: readonly Swipe[],
  window: DayWindow,
): Swipe[] {
  const late: Swipe[] = [];
  for (const own of byPerson(swipes).values()) {
    const first = own.find((swipe) => swipe.state === 'verified' && arrivalOn(swipe, window));
    const firstOfDay = own.find(
      (swipe) => swipe.state === 'verified' && swipe.time >= window.start,
    );
    const carriedOver =
      firstOfDay?.direction === 'out' &&
      insideAt(
        own.filter((swipe) => swipe.time < window.start),
        window.start,
      );
    if (first !== undefined && !carriedOver && first.time > window.lateAfter) late.push(first);
  }
  return late;
}

export interface Absence {
  readonly personKey: string;
  /** An arrival waits for a decision: the person may well be there. */
  readonly pendingConfirmation: boolean;
}

/**
 * Who of `expected` has no verified arrival on the day and was not inside when absence starts. The
 * caller decides whether the day is a working day and whether that instant has passed.
 */
export function absentWorkers(
  expected: readonly string[],
  swipes: readonly SwipeFact[],
  window: DayWindow,
): Absence[] {
  const people = byPerson(swipes);
  return expected.flatMap((personKey) => {
    const own = people.get(personKey) ?? [];
    const arrived = own.some((swipe) => swipe.state === 'verified' && arrivalOn(swipe, window));
    if (arrived || insideAt(own, window.absentAt)) return [];
    const pendingConfirmation = own.some(
      (swipe) => swipe.state === 'unverified' && arrivalOn(swipe, window),
    );
    return [{ personKey, pendingConfirmation }];
  });
}
