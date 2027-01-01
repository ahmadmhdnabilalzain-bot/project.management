import type { BadgeTone } from '../ui';
import type { Activity } from './model/programme';

export type ActivityState = 'done' | 'late' | 'started' | 'notStarted';

export function stateOf(a: Activity): ActivityState {
  if (a.actual_finish_day !== null) return 'done';
  const lateStart = a.actual_start_day === null && a.planned_start_day < -1;
  if (a.planned_finish_day < 0 || lateStart) return 'late';
  return a.actual_start_day === null ? 'notStarted' : 'started';
}

export const STATE_TONE: Record<ActivityState, BadgeTone> = {
  done: 'success',
  late: 'danger',
  started: 'info',
  notStarted: 'neutral',
};
