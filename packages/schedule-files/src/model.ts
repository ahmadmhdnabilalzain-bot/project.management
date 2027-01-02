/**
 * What a programme file says, whatever the format. Keys are the file's own ids, so that a link, a
 * calendar or an export can point back at the row it came from.
 */
import type { IsoDate } from '@pm/progress';

export type ActivityKind = 'task' | 'start_milestone' | 'finish_milestone';
export type LinkType = 'FS' | 'SS' | 'FF' | 'SF';

export interface FileCalendar {
  readonly key: string;
  readonly name: string;
  /** ISO weekdays: 1 is Monday, 7 is Sunday. */
  readonly weekdaysOff: readonly number[];
  readonly holidays: readonly IsoDate[];
  readonly extraWorkingDays: readonly IsoDate[];
  readonly hoursPerDay: number;
}

export interface FileWbsNode {
  readonly key: string;
  readonly parentKey: string | null;
  readonly code: string;
  readonly name: string;
}

export interface FileConstraints {
  readonly startNoEarlierThan: IsoDate | null;
  readonly startNoLaterThan: IsoDate | null;
  readonly finishNoEarlierThan: IsoDate | null;
  readonly finishNoLaterThan: IsoDate | null;
}

export interface FileActivity extends FileConstraints {
  readonly key: string;
  readonly wbsKey: string | null;
  readonly code: string;
  readonly name: string;
  readonly kind: ActivityKind;
  readonly durationDays: number;
  readonly calendarKey: string;
  readonly actualStart: IsoDate | null;
  readonly actualFinish: IsoDate | null;
  readonly remainingDays: number | null;
}

export interface FileLink {
  readonly predecessorKey: string;
  readonly successorKey: string;
  readonly type: LinkType;
  readonly lagDays: number;
}

/** Something read differently from how the file states it. `ref` is a file id or code. */
export interface FileWarning {
  readonly code: WarningCode;
  readonly ref: string;
}

export type WarningCode =
  | 'NOT_UTF8'
  | 'ACTIVITY_SKIPPED'
  | 'LINK_SKIPPED'
  | 'DURATION_ROUNDED'
  | 'DURATION_ELAPSED'
  | 'LAG_ROUNDED'
  | 'CONSTRAINT_UNSUPPORTED'
  | 'CONSTRAINT_SOFTENED'
  | 'CALENDAR_DEFAULTED'
  /** Of an export: the format has no place for it. */
  | 'CODE_NOT_KEPT'
  | 'MUST_FINISH_NOT_KEPT';

export interface FileProgramme {
  readonly projectStart: IsoDate;
  readonly dataDate: IsoDate | null;
  readonly mustFinishBy: IsoDate | null;
  readonly calendars: readonly FileCalendar[];
  readonly wbs: readonly FileWbsNode[];
  readonly activities: readonly FileActivity[];
  readonly links: readonly FileLink[];
  readonly warnings: readonly FileWarning[];
}
