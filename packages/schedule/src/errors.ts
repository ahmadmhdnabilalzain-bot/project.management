export type ScheduleErrorCode =
  | 'SCHEDULE_INPUT_INVALID'
  | 'SCHEDULE_CALENDAR_INVALID'
  | 'SCHEDULE_LINK_UNKNOWN'
  | 'SCHEDULE_LINK_SELF'
  | 'SCHEDULE_LINK_TWICE'
  | 'SCHEDULE_CYCLE'
  | 'SCHEDULE_ACTUAL_INVALID'
  | 'SCHEDULE_OUT_OF_RANGE'
  | 'SCHEDULE_TOO_LARGE';

/** A refused programme. `activityIds` names what the user has to look at. */
export class ScheduleError extends Error {
  readonly code: ScheduleErrorCode;
  readonly activityIds: readonly string[];

  constructor(code: ScheduleErrorCode, message: string, activityIds: readonly string[] = []) {
    super(`${code}: ${message}`);
    this.name = 'ScheduleError';
    this.code = code;
    this.activityIds = activityIds;
  }
}
