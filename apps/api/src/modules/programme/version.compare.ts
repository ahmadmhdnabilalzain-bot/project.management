/** What has moved since a version was saved. Pure. */
import type { Programme, ProgrammeComparison } from '@pm/contracts';
import { movementOn } from '@pm/schedule';
import type { SavedActivity } from './version.repository.js';

type Compared = ProgrammeComparison['activities'][number];

export function compareActivities(
  saved: readonly SavedActivity[],
  programme: Pick<Programme, 'activities' | 'calendars'>,
): Compared[] {
  const before = new Map(saved.map((activity) => [activity.id, activity]));
  const movements = new Map(
    programme.calendars.map((calendar) => [calendar.id, movementOn(calendar)]),
  );
  const kept = programme.activities.map((activity): Compared => {
    const then = before.get(activity.id);
    before.delete(activity.id);
    const moved = movements.get(activity.calendarId);
    const startMovedDays = then && moved ? moved(then.earlyStart, activity.earlyStart) : null;
    const finishMovedDays = then && moved ? moved(then.earlyFinish, activity.earlyFinish) : null;
    const isSame =
      then?.earlyStart === activity.earlyStart && then.earlyFinish === activity.earlyFinish;
    return {
      activityId: activity.id,
      code: activity.code,
      nameEn: activity.nameEn,
      nameAr: activity.nameAr,
      movement: then === undefined ? 'added' : isSame ? 'same' : 'moved',
      savedStart: then?.earlyStart ?? null,
      savedFinish: then?.earlyFinish ?? null,
      start: activity.earlyStart,
      finish: activity.earlyFinish,
      startMovedDays,
      finishMovedDays,
    };
  });
  const removed = [...before.values()].map((then): Compared => ({
    activityId: then.id,
    code: then.code,
    nameEn: then.nameEn,
    nameAr: then.nameAr,
    movement: 'removed',
    savedStart: then.earlyStart,
    savedFinish: then.earlyFinish,
    start: null,
    finish: null,
    startMovedDays: null,
    finishMovedDays: null,
  }));
  return [...kept, ...removed].sort((a, b) => a.code.localeCompare(b.code, 'en'));
}
