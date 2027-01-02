/** What an import keeps so that the same file can be written back. */
import type { CodePage } from '@pm/schedule-files';

export interface ImportMapping {
  /** The code page the caller named for the file, when it could not be told. */
  readonly codePage?: CodePage | undefined;
  /** Activity id to the file's ids and the node it was put under. */
  readonly activities: Readonly<
    Record<
      string,
      { readonly key: string; readonly wbsKey: string | null; readonly nodeId: string }
    >
  >;
  /** Calendar id to the file's id. */
  readonly calendars: Readonly<Record<string, string>>;
  /** Activity id to the calculated dates it had when imported. */
  readonly dates: Readonly<Record<string, string>>;
}

export interface Dated {
  readonly earlyStart: string;
  readonly earlyFinish: string;
  readonly lateStart: string | null;
  readonly lateFinish: string | null;
  readonly totalFloatDays: number | null;
}

/** The dates as one value to compare: a file gets new ones only where they differ. */
export const datesOf = (activity: Dated): string =>
  [
    activity.earlyStart,
    activity.earlyFinish,
    activity.lateStart,
    activity.lateFinish,
    activity.totalFloatDays,
  ].join('|');
