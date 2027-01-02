import type {
  ActionCheckResult,
  MeetingActionCommand,
  MeetingActionEventKind,
  MeetingActionStatus,
} from '@pm/contracts';

/** What decides the steps of one action for one person, on one day. */
export interface ActionPosition {
  readonly status: MeetingActionStatus;
  readonly dueOn: string;
  readonly checkOn: string;
  /** Today in the project's time zone. */
  readonly today: string;
  readonly flagged: boolean;
  /** The person's company is asked to act, and the person may report it done. */
  readonly mayReport: boolean;
  /** The person's company checks it, and the person may decide. */
  readonly mayCheck: boolean;
  /** The person reported it for a company that checks itself, and a colleague may accept. */
  readonly leftToAColleague: boolean;
}

/** Still with the company that acts. */
export const isWithResponsible = (status: MeetingActionStatus): boolean =>
  status === 'open' || status === 'sent_back';

export const isOverdue = (position: Pick<ActionPosition, 'status' | 'dueOn' | 'today'>): boolean =>
  isWithResponsible(position.status) && position.today > position.dueOn;

/** The checker has something to do: it was reported done, or the day of the check has come. */
export const isToCheck = (
  position: Pick<ActionPosition, 'status' | 'checkOn' | 'today'>,
): boolean =>
  position.status === 'reported_done' ||
  (isWithResponsible(position.status) && position.today >= position.checkOn);

/** The status a step leaves behind. */
export const STATUS_AFTER = {
  reportDone: 'reported_done',
  accept: 'accepted',
  sendBack: 'sent_back',
} as const satisfies Record<Exclude<MeetingActionCommand, 'flag' | 'check'>, MeetingActionStatus>;

/** What one recorded check does to the action. */
export interface CheckOutcome {
  readonly status: MeetingActionStatus;
  readonly flagged: boolean;
  /** The step written in the history, when the check changed something. */
  readonly event: MeetingActionEventKind | null;
  /** A reason is asked for, except to accept what was reported done. */
  readonly needsNote: boolean;
}

/** An accepted action takes no more checks; `actionCommands` refuses it before this is asked. */
export function checkOutcome(
  { status, flagged }: Pick<ActionPosition, 'status' | 'flagged'>,
  result: ActionCheckResult,
): CheckOutcome {
  const reported = status === 'reported_done';
  if (result === 'done') {
    return { status: 'accepted', flagged: false, event: 'accepted', needsNote: !reported };
  }
  if (reported) return { status: 'sent_back', flagged: true, event: 'sent_back', needsNote: true };
  return { status, flagged: true, event: flagged ? null : 'flagged', needsNote: true };
}

export function actionCommands(position: ActionPosition): MeetingActionCommand[] {
  const { status, flagged, mayReport, mayCheck, checkOn, today } = position;
  const commands: MeetingActionCommand[] = [];
  if (mayReport && isWithResponsible(status)) commands.push('reportDone');
  // A checker may accept what they found done although nobody reported it.
  const over = status === 'accepted' || status === 'cancelled';
  if (mayCheck && !over && !position.leftToAColleague) commands.push('accept');
  if (mayCheck && status === 'reported_done') commands.push('sendBack');
  if (mayCheck && isWithResponsible(status) && today >= checkOn && !flagged) commands.push('flag');
  // Recording what was found is open at any time: "done" is refused apart, where it must be.
  if (mayCheck && !over) commands.push('check');
  return commands;
}
