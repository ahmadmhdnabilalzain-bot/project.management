import projectSeed from 'demo-seed:01-project.yaml';
import programmeSeed from 'demo-seed:16-provisional-programme.yaml';
import { describe, expect, it } from 'vitest';
import type { ActivitySeed, ProjectSeed } from '../data';
import { curve, lookAhead, matrix, progressOf, schedule } from './programme';

const project = projectSeed as unknown as ProjectSeed;
const { provisional_programme } = programmeSeed as unknown as {
  provisional_programme: { activities: ActivitySeed[] };
};
const activities = schedule(provisional_programme.activities, project);
const one = (id: string) => activities.find((a) => a.id === id);

describe('the programme figures', () => {
  it('agree_with_the_project_as_a_whole_and_package_by_package', () => {
    const whole = progressOf(activities);
    expect(whole?.actual).toBeCloseTo(54.5, 1);
    expect(Math.abs((whole?.planned ?? 0) - 60.9)).toBeLessThan(0.11);
    for (const pkg of project.work_packages) {
      const figures = progressOf(activities.filter((a) => a.work_package === pkg.id));
      expect(Math.abs((figures?.actual ?? -1) - pkg.actual_pct)).toBeLessThan(0.11);
      expect(Math.abs((figures?.planned ?? -1) - pkg.planned_pct)).toBeLessThan(0.11);
    }
  });

  it('forecast_every_milestone_as_the_project_says', () => {
    for (const milestone of project.milestones) {
      const driving = activities.filter((a) => a.milestone === milestone.id);
      if (driving.length === 0) continue;
      expect([milestone.id, Math.max(...driving.map((a) => a.finish))]).toEqual([
        milestone.id,
        milestone.actual_day ?? milestone.forecast_day,
      ]);
    }
  });

  it('give_the_late_enclosure_negative_float_and_keep_the_handover', () => {
    expect(one('bla-009')?.float).toBe(-20);
    expect(one('bla-009')?.critical).toBe(true);
    expect(one('bla-001')?.float).toBeNull();
    expect(Math.max(...activities.map((a) => a.finish))).toBe(project.project.handover_day);
    expect(activities.some((a) => a.float !== null && a.float > 0)).toBe(true);
  });

  it('draw_a_curve_that_passes_through_today_and_ends_full', () => {
    const days = curve(activities, project);
    const today = days.find((d) => d.day === 0);
    expect(today?.actual).toBeCloseTo(54.5, 1);
    expect(today?.forecast).toBeCloseTo(54.5, 1);
    expect(Math.abs((today?.planned ?? 0) - 60.9)).toBeLessThan(0.11);
    expect(days.at(-1)?.planned).toBeCloseTo(100, 1);
    expect(days.at(-1)?.forecast).toBeCloseTo(100, 1);
  });

  it('sort_work_by_floor_and_trade_and_look_three_weeks_ahead', () => {
    const l6 = matrix(activities).find((row) => row.floor === 'L6');
    expect(l6?.cells.find((c) => c.group === 'facade')?.progress?.actual).toBeCloseTo(12.5, 1);
    const next = lookAhead(activities);
    expect(next.every((a) => a.start <= 21 && a.actual_finish_day === null)).toBe(true);
    expect(next.length).toBeGreaterThan(20);
  });
});
