/** What may happen to a request for information, and how its clock is counted (design 02 §3.6). */
import type { RfiAction, RfiState } from '@pm/contracts';
import {
  addDays,
  type CivilDate,
  civilDate,
  daysBetween,
  dubaiDateOf,
} from '../../../../platform/calendar/civil-date.js';
import {
  type WorkingCalendar,
  workingDayFrom,
} from '../../../../platform/calendar/working-calendar.js';

export interface RfiPosition {
  readonly state: RfiState;
  /** A clarification is asked once (BP-4.2.4). */
  readonly clarificationAsked: boolean;
  /** The company asked has left the project. */
  readonly toBeSentAgain: boolean;
}

export interface RfiRights {
  readonly mayEdit: boolean;
  readonly maySubmit: boolean;
  readonly mayClose: boolean;
  readonly mayRespond: boolean;
  readonly mayReopen: boolean;
}

interface Rule {
  readonly right: keyof RfiRights;
  readonly from: readonly RfiState[];
}

export const RFI_RULES: Readonly<Record<RfiAction, Rule>> = {
  edit: { right: 'mayEdit', from: ['draft'] },
  issue: { right: 'maySubmit', from: ['draft'] },
  requestClarification: { right: 'mayRespond', from: ['open'] },
  reply: { right: 'mayEdit', from: ['clarification_requested'] },
  answer: { right: 'mayRespond', from: ['open'] },
  close: { right: 'mayClose', from: ['answered'] },
  void: { right: 'mayClose', from: ['open', 'clarification_requested'] },
  reopen: { right: 'mayReopen', from: ['answered'] },
  redirect: { right: 'maySubmit', from: ['open', 'clarification_requested'] },
};

const NEED_THE_ASKED: ReadonlySet<RfiAction> = new Set(['requestClarification', 'reply', 'answer']);

export function stateAllows(action: RfiAction, at: RfiPosition): boolean {
  if (action === 'requestClarification' && at.clarificationAsked) return false;
  // With nobody on the other side there is nothing to say to it, and only then a new company.
  if (action === 'redirect' && !at.toBeSentAgain) return false;
  if (at.toBeSentAgain && NEED_THE_ASKED.has(action)) return false;
  return RFI_RULES[action].from.includes(at.state);
}

export const positionOf = (rfi: {
  readonly state: RfiState;
  readonly clarificationAskedAt: Date | null;
  readonly toBeSentAgain: boolean;
}): RfiPosition => ({
  state: rfi.state,
  clarificationAsked: rfi.clarificationAskedAt !== null,
  toBeSentAgain: rfi.toBeSentAgain,
});

export function actionsFor(at: RfiPosition, rights: RfiRights): RfiAction[] {
  return (Object.keys(RFI_RULES) as RfiAction[]).filter(
    (action) => rights[RFI_RULES[action].right] && stateAllows(action, at),
  );
}

/** A due date on a day off moves to the next working day (RULINGS §33). */
export function dueAfter(calendar: WorkingCalendar, sentAt: Date, days: number): CivilDate {
  return workingDayFrom(calendar, addDays(dubaiDateOf(sentAt), days));
}

/** The reply moves the due date by the calendar days the clock stood still. */
export function resumed(
  calendar: WorkingCalendar,
  clock: { readonly dueOn: string; readonly askedAt: Date; readonly repliedAt: Date },
): { readonly dueOn: CivilDate; readonly pausedDays: number } {
  const pausedDays = daysBetween(dubaiDateOf(clock.askedAt), dubaiDateOf(clock.repliedAt));
  const moved = addDays(civilDate(clock.dueOn), pausedDays);
  return { dueOn: workingDayFrom(calendar, moved), pausedDays };
}

/** Only an open request runs late: a clock that stands cannot. */
export const isOverdue = (state: RfiState, dueOn: string | null, now: Date): boolean =>
  state === 'open' && dueOn !== null && dueOn < dubaiDateOf(now);
