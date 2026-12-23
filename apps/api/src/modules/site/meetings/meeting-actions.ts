import { MEETING_ACTIONS, type MeetingAction, type MeetingStatus } from '@pm/contracts';

/** What the screen needs to know about the meeting and the caller to offer actions. */
export interface MeetingPosition {
  readonly status: MeetingStatus;
  readonly seriesActive: boolean;
  readonly hasAgenda: boolean;
  /** The caller's company chairs the meeting. */
  readonly isChair: boolean;
  /** The caller's company holds the originator grant on the series. */
  readonly originatesSeries: boolean;
  /** The company may write and the person holds `meeting:edit`. */
  readonly mayEdit: boolean;
}

/** The statuses each command of `MeetingService` accepts. */
const FROM: Readonly<Record<Exclude<MeetingAction, 'endSeries'>, readonly MeetingStatus[]>> = {
  addAgendaItem: ['scheduled'],
  issueAgenda: ['scheduled'],
  open: ['agenda_issued'],
  recordAttendance: ['in_progress', 'held'],
  close: ['in_progress'],
  reschedule: ['scheduled', 'agenda_issued'],
  cancel: ['scheduled', 'agenda_issued'],
};

/** The actions to offer. Each command checks again: this only decides what is shown. */
export function meetingActions(position: MeetingPosition): MeetingAction[] {
  if (!position.mayEdit) return [];
  return MEETING_ACTIONS.filter((action) => {
    if (action === 'endSeries') return position.originatesSeries && position.seriesActive;
    if (action === 'issueAgenda' && !position.hasAgenda) return false;
    return position.isChair && FROM[action].includes(position.status);
  });
}
