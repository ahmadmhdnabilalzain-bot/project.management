/** Storing what a change made of the programme. Runs inside the caller's scoped transaction. */
import type { ProgrammeActivity, ProgrammeCalendar } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { markHeldByOthers } from './held.queries.js';
import { ProgrammeError } from './programme.errors.js';
import type { ProgrammeDeps } from './programme.service.js';
import type { ProgrammeState } from './programme.state.js';

type WriterDeps = Pick<ProgrammeDeps, 'repository' | 'calendars'>;

/** Removals before additions, calendars before the activities that use them. */
export async function writeState(
  deps: WriterDeps,
  tx: TenantTransaction,
  scope: { tenantId: string; projectId: string },
  before: ProgrammeState,
  after: ProgrammeState,
  activities: readonly ProgrammeActivity[],
): Promise<void> {
  const { repository } = deps;
  const gone = <T>(from: ReadonlyMap<string, T>, to: ReadonlyMap<string, T>): [string, T][] =>
    [...from].filter(([key]) => !to.has(key));
  const differs = <T>(from: ReadonlyMap<string, T>, to: ReadonlyMap<string, T>): T[] =>
    [...to].filter(([key, value]) => from.get(key) !== value).map(([, value]) => value);

  await repository.removeLinks(
    tx,
    scope.projectId,
    gone(before.links, after.links).map(([, link]) => link),
  );
  await repository.removeActivities(
    tx,
    scope.projectId,
    gone(before.activities, after.activities).map(([id]) => id),
  );
  await writeCalendars(deps, tx, scope, differs(before.calendars, after.calendars));
  await repository.upsertActivities(tx, scope, activities);
  await deps.calendars.remove(
    tx,
    scope.projectId,
    'schedule',
    gone(before.calendars, after.calendars).map(([id]) => id),
  );
  await repository.upsertLinks(tx, scope, differs(before.links, after.links));
  // Written by the owner, which sees every row: a limited reader could not work this out.
  await markHeldByOthers(tx, scope.projectId);
}

export async function calendarsOf(
  deps: WriterDeps,
  tx: TenantTransaction,
  projectId: string,
): Promise<ProgrammeCalendar[]> {
  const rows = await deps.calendars.list(tx, projectId, 'schedule');
  return rows.map((row) => ({
    ...row,
    weekdaysOff: [...row.weekdaysOff],
    holidays: [...row.holidays],
    extraWorkingDays: [...row.extraWorkingDays],
  }));
}

export async function writeCalendars(
  deps: WriterDeps,
  tx: TenantTransaction,
  scope: { tenantId: string; projectId: string },
  calendars: readonly ProgrammeCalendar[],
): Promise<void> {
  if (!(await deps.calendars.upsert(tx, scope, 'schedule', calendars))) {
    throw new ProgrammeError('referenceInvalid', 'A calendar id is in use for another kind.');
  }
}

/** The activities whose stored row differs, so that a small edit writes few rows. */
export function changedActivities(
  stored: ReadonlyMap<string, ProgrammeActivity>,
  calculated: readonly ProgrammeActivity[],
): ProgrammeActivity[] {
  return calculated.filter((activity) => {
    const before = stored.get(activity.id);
    if (before === undefined) return true;
    return (Object.keys(activity) as (keyof ProgrammeActivity)[]).some(
      (key) => activity[key] !== before[key],
    );
  });
}
