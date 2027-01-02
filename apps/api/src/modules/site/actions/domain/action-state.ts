import type { MeetingActionCommand, MeetingActionStatus } from '@pm/contracts';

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
} as const satisfies Record<Exclude<MeetingActionCommand, 'flag'>, MeetingActionStatus>;

export function actionCommands(position: ActionPosition): MeetingActionCommand[] {
  const { status, flagged, mayReport, mayCheck, checkOn, today } = position;
  const commands: MeetingActionCommand[] = [];
  if (mayReport && isWithResponsible(status)) commands.push('reportDone');
  // A checker may accept what they found done although nobody reported it.
  if (mayCheck && status !== 'accepted' && !position.leftToAColleague) commands.push('accept');
  if (mayCheck && status === 'reported_done') commands.push('sendBack');
  if (mayCheck && isWithResponsible(status) && today >= checkOn && !flagged) commands.push('flag');
  return commands;
}
