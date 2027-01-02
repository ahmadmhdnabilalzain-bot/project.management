/** What is due in the coming weeks and what holds it. Pure. */
import type { LookAhead, Programme, ProgrammeActivity, ProgrammeLink } from '@pm/contracts';
import { fromEpochDay, toEpochDay } from '@pm/progress';
import type { OpenBlocker } from '../blockers/index.js';

const DAYS_IN_WEEK = 7;

/** A link from a start holds until the predecessor starts; one from a finish until it finishes. */
const holds = (type: ProgrammeLink['type'], predecessor: ProgrammeActivity): boolean =>
  type === 'SS' || type === 'SF' ? predecessor.status === 'planned' : predecessor.status !== 'done';

const named = ({ id, code, nameEn, nameAr }: ProgrammeActivity) => ({
  activityId: id,
  code,
  nameEn,
  nameAr,
});

export const windowEnd = (from: string, weeks: number): string =>
  fromEpochDay(toEpochDay(from) + weeks * DAYS_IN_WEEK - 1);

export function lookAhead({
  programme,
  from,
  weeks,
  blockers,
  heldByOthers = new Set(),
}: {
  readonly programme: Pick<Programme, 'activities' | 'links'>;
  readonly from: string;
  readonly weeks: number;
  readonly blockers: readonly OpenBlocker[];
  /** For an own-company view: the predecessors it does not see are only counted as "some". */
  readonly heldByOthers?: ReadonlySet<string>;
}): LookAhead {
  const to = windowEnd(from, weeks);
  const byId = new Map(programme.activities.map((activity) => [activity.id, activity]));
  const waitingOn = (id: string) =>
    programme.links.flatMap((link) => {
      const predecessor = link.successorId === id ? byId.get(link.predecessorId) : undefined;
      if (predecessor === undefined || !holds(link.type, predecessor)) return [];
      return [{ ...named(predecessor), type: link.type }];
    });
  const activities = programme.activities
    .filter((activity) => activity.status !== 'done' && activity.earlyStart <= to)
    .sort((a, b) => a.earlyStart.localeCompare(b.earlyStart) || a.code.localeCompare(b.code, 'en'))
    .map((activity) => ({
      ...named(activity),
      start: activity.earlyStart,
      finish: activity.earlyFinish,
      isStarted: activity.status === 'started',
      isOverdue: activity.earlyFinish < from,
      isCritical: activity.critical,
      waitingOn: waitingOn(activity.id),
      isHeldByOthers: heldByOthers.has(activity.id),
      blockers: blockers
        .filter((blocker) => blocker.wbsNodeId === activity.wbsNodeId)
        .map(({ id, ref, titleEn, titleAr }) => ({ id, ref, titleEn, titleAr })),
    }));
  return { from, to, activities };
}
