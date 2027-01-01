/** The handover's prospects, computed from the programme's activities alone. */
import type { ActivitySeed, ProjectSeed } from '../data';
import { schedule } from './programme';

export function outlookOf(activities: readonly ActivitySeed[], project: ProjectSeed) {
  // Without the milestones, float is what an activity can slip before the handover moves.
  const toHandover = schedule(activities, { ...project, milestones: [] });
  const open = toHandover.filter((a) => a.float !== null);
  const late = open.filter((a) => a.finish > a.planned_finish_day);
  const forecast = Math.max(...toHandover.map((a) => a.finish));
  const baseline = project.project.handover_day;
  const slipping = project.milestones.find((m) => m.status === 'slipping');
  return {
    forecast,
    baseline,
    slip: Math.max(0, forecast - baseline),
    /** One day lost on any of these moves the handover. */
    noFloat: open.filter((a) => (a.float ?? 1) <= 0),
    floatOfLate: Math.max(0, Math.min(...late.map((a) => a.float ?? 0))),
    lateMilestone: slipping
      ? { days: slipping.forecast_day - slipping.baseline_day, forecast: slipping.forecast_day }
      : undefined,
  };
}
