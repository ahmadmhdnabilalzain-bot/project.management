/**
 * A programme in memory, and a change applied to it. Pure: the service loads the state, changes
 * it, calculates it and writes what differs.
 */
import {
  type ChangeProgramme,
  type DateLimits,
  isAllowedConstraints,
  limitsOf,
  type Programme,
  type ProgrammeActivity,
  type ProgrammeActivityInput,
  type ProgrammeCalendar,
  type ProgrammeLink,
} from '@pm/contracts';
import { schedule, type ActivityInput, type ScheduleInput } from '@pm/schedule';
import { ProgrammeError, refusalOf } from './programme.errors.js';

export type Settings = Pick<
  Programme,
  'projectStart' | 'dataDate' | 'mustFinishBy' | 'lagCalendar'
>;

export interface ProgrammeState {
  readonly settings: Settings;
  readonly calendars: ReadonlyMap<string, ProgrammeCalendar>;
  readonly activities: ReadonlyMap<string, ProgrammeActivityInput>;
  /** Keyed by `linkKey`. */
  readonly links: ReadonlyMap<string, ProgrammeLink>;
}

export interface Calculated {
  readonly projectFinish: string | null;
  readonly activities: readonly ProgrammeActivity[];
}

export const linkKey = (link: Pick<ProgrammeLink, 'predecessorId' | 'successorId' | 'type'>) =>
  `${link.predecessorId}/${link.successorId}/${link.type}`;

/** A programme with nothing in it yet. */
export const emptyState = (projectStart: string): ProgrammeState => ({
  settings: { projectStart, dataDate: null, mustFinishBy: null, lagCalendar: 'predecessor' },
  calendars: new Map(),
  activities: new Map(),
  links: new Map(),
});

/** The state after the change. Removals first, so an id may be removed and added at once. */
export function applyChange(state: ProgrammeState, change: ChangeProgramme): ProgrammeState {
  const calendars = new Map(state.calendars);
  const activities = new Map(state.activities);
  const links = new Map(state.links);
  for (const id of change.removeCalendarIds ?? []) calendars.delete(id);
  for (const calendar of change.upsertCalendars ?? []) calendars.set(calendar.id, calendar);
  const removed = new Set(change.removeActivityIds ?? []);
  for (const id of removed) activities.delete(id);
  for (const [key, link] of links) {
    if (removed.has(link.predecessorId) || removed.has(link.successorId)) links.delete(key);
  }
  for (const activity of change.upsertActivities ?? []) activities.set(activity.id, activity);
  for (const link of change.removeLinks ?? []) links.delete(linkKey(link));
  for (const link of change.upsertLinks ?? []) links.set(linkKey(link), link);
  const given = Object.entries(change.settings ?? {}).filter(([, value]) => value !== undefined);
  const settings: Settings = { ...state.settings, ...Object.fromEntries(given) };
  assertConsistent(activities, calendars);
  return { settings, calendars, activities, links };
}

function assertConsistent(
  activities: ProgrammeState['activities'],
  calendars: ProgrammeState['calendars'],
): void {
  const codes = new Set<string>();
  for (const activity of activities.values()) {
    if (!calendars.has(activity.calendarId)) {
      throw new ProgrammeError('calendarInUse', 'An activity uses a calendar that is not there.', {
        clientParams: { activities: activity.code },
      });
    }
    if (codes.has(activity.code)) {
      throw new ProgrammeError('activityInvalid', 'Two activities have the same code.', {
        clientParams: { activities: activity.code },
      });
    }
    codes.add(activity.code);
    if (!isAllowedConstraints(activity)) {
      throw new ProgrammeError('activityInvalid', 'The two constraints do not go together.', {
        clientParams: { activities: activity.code },
      });
    }
  }
}

const optional = <K extends string>(key: K, value: string | null): Partial<Record<K, string>> =>
  value === null ? {} : ({ [key]: value } as Record<K, string>);

const statedLimits = (limits: DateLimits): Partial<ActivityInput> =>
  Object.fromEntries(Object.entries(limits).filter(([, date]) => date !== null));

function inputOf(activity: ProgrammeActivityInput): ActivityInput {
  return {
    id: activity.id,
    kind: activity.kind,
    duration: activity.durationDays,
    calendarId: activity.calendarId,
    ...statedLimits(limitsOf(activity)),
    ...optional('actualStart', activity.actualStart),
    ...optional('actualFinish', activity.actualFinish),
    ...(activity.remainingDays === null ? {} : { remainingDuration: activity.remainingDays }),
  };
}

function scheduleInputOf(state: ProgrammeState): ScheduleInput {
  const { projectStart, dataDate, mustFinishBy, lagCalendar } = state.settings;
  return {
    projectStart,
    lagCalendar,
    ...optional('dataDate', dataDate),
    ...optional('mustFinishBy', mustFinishBy),
    calendars: [...state.calendars.values()],
    activities: [...state.activities.values()].map(inputOf),
    links: [...state.links.values()].map(({ lagDays, ...link }) => ({ ...link, lag: lagDays })),
  };
}

/** The dates and float of every activity, or the refusal that names what is wrong. */
export function calculate(state: ProgrammeState): Calculated {
  let result: ReturnType<typeof schedule>;
  try {
    result = schedule(scheduleInputOf(state));
  } catch (error) {
    throw refusalOf(error, (id) => state.activities.get(id)?.code);
  }
  const activities = [...state.activities.values()].map((activity): ProgrammeActivity => {
    const dates = result.activities.get(activity.id);
    if (dates === undefined) throw new Error('The calculation left an activity out.');
    const { totalFloat, freeFloat, ...rest } = dates;
    return { ...activity, ...rest, totalFloatDays: totalFloat, freeFloatDays: freeFloat };
  });
  return { projectFinish: result.projectFinish, activities };
}
