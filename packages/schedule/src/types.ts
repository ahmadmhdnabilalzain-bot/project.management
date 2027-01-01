import type { IsoDate } from '@pm/progress';

export type ActivityKind = 'task' | 'start_milestone' | 'finish_milestone';

/** The predecessor's side first, then the successor's: finish to start, start to start, and so on. */
export type LinkType = 'FS' | 'SS' | 'FF' | 'SF';

/** Calendars are data: UAE holidays follow the moon and are never computed here. */
export interface CalendarInput {
  readonly id: string;
  /** ISO weekdays that are not worked, 1 (Monday) to 7 (Sunday). */
  readonly weekdaysOff: readonly number[];
  readonly holidays: readonly IsoDate[];
  /** Days worked although the week or a holiday says otherwise. */
  readonly extraWorkingDays?: readonly IsoDate[];
}

export interface ActivityInput {
  readonly id: string;
  readonly kind: ActivityKind;
  /** Working days of the activity's calendar: 1 or more for a task, 0 for a milestone. */
  readonly duration: number;
  readonly calendarId: string;
  readonly startNoEarlierThan?: IsoDate;
  readonly startNoLaterThan?: IsoDate;
  readonly finishNoEarlierThan?: IsoDate;
  readonly finishNoLaterThan?: IsoDate;
  readonly actualStart?: IsoDate;
  readonly actualFinish?: IsoDate;
  /** Working days left of a task that has started and not finished. */
  readonly remainingDuration?: number;
}

export interface LinkInput {
  readonly predecessorId: string;
  readonly successorId: string;
  readonly type: LinkType;
  /** Working days of the lag calendar; negative is a lead. */
  readonly lag: number;
}

export interface ScheduleInput {
  readonly projectStart: IsoDate;
  /** The status date of an update: nothing unfinished is planned before it. */
  readonly dataDate?: IsoDate;
  readonly mustFinishBy?: IsoDate;
  /** Whose calendar counts a lag. Primavera's default is the predecessor's. */
  readonly lagCalendar?: 'predecessor' | 'successor';
  readonly calendars: readonly CalendarInput[];
  readonly activities: readonly ActivityInput[];
  readonly links: readonly LinkInput[];
}

export interface ActivityResult {
  readonly status: 'planned' | 'started' | 'done';
  readonly earlyStart: IsoDate;
  readonly earlyFinish: IsoDate;
  /** Null once finished, as are both floats. */
  readonly lateStart: IsoDate | null;
  readonly lateFinish: IsoDate | null;
  readonly totalFloat: number | null;
  readonly freeFloat: number | null;
  readonly critical: boolean;
}

export interface ScheduleResult {
  /** Null for a programme with no activity. */
  readonly projectFinish: IsoDate | null;
  readonly activities: ReadonlyMap<string, ActivityResult>;
  /** `date` moved by working days of the activity's calendar. */
  readonly addWorkingDays: (activityId: string, date: IsoDate, days: number) => IsoDate;
}
