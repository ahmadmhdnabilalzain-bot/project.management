/**
 * The rules of the communication screens, from the demo data. Days are whole days from today, so
 * the story is current on whatever day the demo runs.
 */

import { workingDayFrom } from '../working-days';

export interface FollowEvent {
  readonly kind: 'said' | 'assigned' | 'not_done' | 'flagged' | 'new_date' | 'done' | 'accepted';
  readonly by: string;
  /** What `plus` counts from: the meeting, the check day or today. */
  readonly base: 'm' | 'c' | 't';
  readonly plus: number;
  readonly note: string | null;
  readonly note_ar: string | null;
  readonly picture: string | null;
}

export interface FollowUp {
  readonly code: string;
  readonly meeting: string;
  readonly item: number;
  readonly owner: string;
  readonly checker: string;
  readonly title: string;
  readonly title_ar: string;
  readonly check: 'tuesday' | 'today';
  readonly due_base: 'm' | 't';
  readonly due_plus: number;
  /** Days from the day the new date was set. */
  readonly new_due_plus: number | null;
  /** A whole course from the meeting to the acceptance, listed first. */
  readonly featured?: boolean | undefined;
  readonly events: readonly FollowEvent[];
}

/** An action of the meeting register that has no follow-up course of its own. */
export interface PlainAction {
  readonly code: string;
  readonly title: string;
  readonly title_ar?: string | undefined;
  readonly origin_meeting: string;
  readonly owner: string;
  readonly due_day: number;
  readonly status: 'open' | 'closed';
}

export interface Meeting {
  readonly id: string;
  readonly held_day: number | null;
  readonly scheduled_day: number;
}

export type ActionState =
  'open' | 'check_today' | 'overdue' | 'not_done' | 'flagged' | 'new_date' | 'done' | 'accepted';

export interface Step {
  readonly kind: FollowEvent['kind'];
  readonly by: string;
  readonly day: number;
  readonly note: string | null;
  readonly note_ar: string | null;
  readonly picture: string | null;
}

export interface Action {
  readonly code: string;
  readonly featured: boolean;
  readonly title: string;
  readonly titleAr: string;
  readonly meeting: string;
  /** The line of the minutes it comes from; `null` for an action listed below them. */
  readonly item: number | null;
  readonly owner: string;
  readonly checker: string | null;
  /** The date that now holds: the one agreed, or the new one. */
  readonly dueDay: number;
  /** What was said in the meeting; neither is ever overwritten. */
  readonly saidDueDay: number;
  readonly checkDay: number | null;
  /** The new date, once one has been set. */
  readonly newDueDay: number | null;
  /** The check still to come; `null` when nothing is left to check. */
  readonly nextCheckDay: number | null;
  /** The last check or completion that has happened. */
  readonly checked: Step | null;
  readonly state: ActionState;
  readonly isOverdue: boolean;
  readonly steps: readonly Step[];
}

const TUESDAY = 2;

/** The first Tuesday after the day `after`, as days from today. `weekday` of today: 0 is Sunday. */
export function tuesdayAfter(after: number, weekday: number): number {
  const day = after + 1;
  return day + ((((TUESDAY - weekday - day) % 7) + 7) % 7);
}

/** The weekday of a `YYYY-MM-DD`. */
export const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/** The state the last thing that happened leaves it in; `undefined` while nothing has. */
function outcomeOf(kind: Step['kind'] | undefined): ActionState | undefined {
  return kind === undefined || kind === 'said' || kind === 'assigned' ? undefined : kind;
}

/**
 * The Tuesday a row is checked. A row counted from today that nobody has checked yet waits for
 * the coming Tuesday, never one that has gone by.
 */
function checkTuesday(row: FollowUp, meetingDay: number, weekday: number): number {
  const isStillToCome = row.due_base === 't' && row.events.every((e) => e.base !== 'c');
  return tuesdayAfter(isStillToCome ? -1 : meetingDay, weekday);
}

export function followedAction(row: FollowUp, meetingDay: number, today: string): Action {
  // No date of an action falls on a Saturday or a Sunday, whoever has to act.
  const workedDay = (day: number) => workingDayFrom(day, today, false);
  const checkDay =
    row.check === 'today' ? workedDay(0) : checkTuesday(row, meetingDay, weekdayOf(today));
  const bases = { m: meetingDay, c: checkDay, t: 0 };
  let previous = meetingDay;
  const course = row.events.map((event) => {
    const planned = bases[event.base] + event.plus;
    // What was said in the meeting happened then; later steps fall on a day worked, in order.
    const day =
      event.kind === 'said' || event.kind === 'assigned'
        ? planned
        : workedDay(Math.max(planned, previous));
    previous = day;
    return {
      kind: event.kind,
      by: event.by,
      day,
      note: event.note,
      note_ar: event.note_ar,
      picture: event.picture,
    };
  });
  // Nothing has happened on a day that has not come.
  const steps: readonly Step[] = course.filter((step) => step.day <= 0);
  const outcome = outcomeOf(steps.at(-1)?.kind);
  const newDate = steps.find((s) => s.kind === 'new_date');
  const planned = workedDay(bases[row.due_base] + row.due_plus);
  // Work that is checked on a Tuesday is due by that day.
  const saidDueDay = row.check === 'tuesday' ? Math.min(planned, checkDay) : planned;
  const newDueDay =
    newDate && row.new_due_plus !== null ? workedDay(newDate.day + row.new_due_plus) : null;
  const dueDay = newDueDay ?? saidDueDay;
  const waiting = checkDay === 0 ? 'check_today' : dueDay < 0 ? 'overdue' : 'open';
  // The owner saying "done" is not a check.
  const checked =
    [...steps].reverse().find((s) => ['not_done', 'flagged', 'accepted'].includes(s.kind)) ?? null;
  const nextCheck = (): number | null => {
    if (outcome === 'accepted') return null;
    if (newDueDay !== null) return workedDay(Math.max(newDueDay, 0));
    if (checked) return tuesdayAfter(Math.max(checked.day, -1), weekdayOf(today));
    return outcome === 'done' ? workedDay(Math.max(checkDay, 0)) : Math.max(checkDay, 0);
  };
  return {
    code: row.code,
    featured: row.featured ?? false,
    title: row.title,
    titleAr: row.title_ar,
    meeting: row.meeting,
    item: row.item,
    owner: row.owner,
    checker: row.checker,
    dueDay,
    saidDueDay,
    checkDay,
    newDueDay,
    nextCheckDay: nextCheck(),
    checked,
    state: outcome ?? waiting,
    isOverdue: outcome !== 'done' && outcome !== 'accepted' && dueDay < 0,
    steps,
  };
}

export function plainAction(row: PlainAction, today: string): Action {
  const closed = row.status === 'closed';
  const dueDay = workingDayFrom(row.due_day, today, false);
  const isOverdue = !closed && dueDay < 0;
  return {
    code: row.code,
    featured: false,
    title: row.title,
    titleAr: row.title_ar ?? row.title,
    meeting: row.origin_meeting,
    item: null,
    owner: row.owner,
    checker: null,
    dueDay,
    saidDueDay: dueDay,
    checkDay: null,
    newDueDay: null,
    nextCheckDay: null,
    checked: null,
    state: closed ? 'accepted' : isOverdue ? 'overdue' : 'open',
    isOverdue,
    steps: [],
  };
}

const dayOfMeeting = (meeting: Meeting): number => meeting.held_day ?? meeting.scheduled_day;

export function allActions(
  meetings: readonly Meeting[],
  followUps: readonly FollowUp[],
  plain: readonly PlainAction[],
  today: string,
): readonly Action[] {
  const held = new Map(meetings.map((m) => [m.id, dayOfMeeting(m)]));
  return [
    ...plain.map((row) => plainAction(row, today)),
    ...followUps.map((row) => followedAction(row, held.get(row.meeting) ?? 0, today)),
  ].sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
}

/** The tasks of one person: what they must do, or must check. For the bell and "My work". */
export function tasksOfPerson(personaId: string, actions: readonly Action[]): readonly Action[] {
  return actions.filter(
    (a) =>
      (a.owner === personaId && a.state !== 'accepted') ||
      (a.checker === personaId && (a.state === 'done' || a.state === 'check_today')),
  );
}

/** Actions of earlier meetings not yet done on the day of `meetingId`, with their age in days. */
export function carriedOver(
  actions: readonly Action[],
  meetings: readonly Meeting[],
  meetingId: string,
): readonly { readonly action: Action; readonly age: number }[] {
  const days = new Map(meetings.map((m) => [m.id, dayOfMeeting(m)]));
  const day = days.get(meetingId);
  if (day === undefined) return [];
  return actions.flatMap((action) => {
    const born = days.get(action.meeting);
    if (born === undefined || born >= day) return [];
    const finished = action.steps.find((s) => s.kind === 'done' || s.kind === 'accepted')?.day;
    const wasOpen =
      finished === undefined
        ? action.state !== 'accepted'
        : // Finished on or after the day of this meeting: it was still open then.
          finished >= day;
    return wasOpen ? [{ action, age: day - born }] : [];
  });
}

/* ---------------------------------------------------------------- who sees what */

export interface Watcher {
  readonly side: 'client' | 'consultant' | 'contractor' | 'other';
  readonly companyId: string | undefined;
}

const has = (watcher: Watcher, companies: readonly (string | null)[]): boolean =>
  watcher.companyId !== undefined && companies.includes(watcher.companyId);

/** The client's side reads the project's correspondence; others what they sent or were sent. */
export const seesLetter = (
  watcher: Watcher,
  letter: { from_company: string; to_company: string; cc_companies: readonly string[] },
): boolean =>
  watcher.side === 'client' ||
  has(watcher, [letter.from_company, letter.to_company, ...letter.cc_companies]);

export const seesTransmittal = (
  watcher: Watcher,
  transmittal: { from_company: string; to_companies: readonly string[] },
): boolean =>
  watcher.side === 'client' ||
  has(watcher, [transmittal.from_company, ...transmittal.to_companies]);

/** The named person and address at a subcontractor are for the company that wrote to them. */
export const seesContact = (watcher: Watcher, send: { from_company: string }): boolean =>
  watcher.companyId === send.from_company;

/** A tender is known to the company that runs it (L-039). */
export const seesTender = (watcher: Watcher, tender: { employer_company: string }): boolean =>
  watcher.companyId === tender.employer_company;

/** The client side and the consultants see every decision; others only what touches them. */
export const seesDecision = (
  watcher: Watcher,
  decision: { affected_company: string; addressed_company: string },
): boolean =>
  watcher.side === 'client' ||
  watcher.side === 'consultant' ||
  has(watcher, [decision.affected_company, decision.addressed_company]);

export const seesCloseout = (
  watcher: Watcher,
  item: { provider_company: string; via_company: string | null; reviewer_company: string },
): boolean =>
  watcher.side === 'client' ||
  has(watcher, [item.provider_company, item.via_company, item.reviewer_company]);

/** Days a request has waited, to its answer or to today. */
export const daysWaited = (rfi: { raised_day: number; answered_day: number | null }): number =>
  (rfi.answered_day ?? 0) - rfi.raised_day;

export type RfiState = 'open' | 'overdue' | 'answered' | 'closed';

export const rfiState = (rfi: {
  status: 'open' | 'answered' | 'closed';
  response_due_day: number;
}): RfiState => (rfi.status === 'open' && rfi.response_due_day < 0 ? 'overdue' : rfi.status);
