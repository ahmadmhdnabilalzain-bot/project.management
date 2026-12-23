import { describe, expect, it } from 'vitest';
import project from 'demo-seed:01-project.yaml';
import programme from 'demo-seed:16-provisional-programme.yaml';
import type { ActivitySeed, ProjectSeed } from '../data';
import { outlookOf } from './outlook';

const activities = (programme as { provisional_programme: { activities: ActivitySeed[] } })
  .provisional_programme.activities;
const outlook = outlookOf(activities, project as ProjectSeed);

describe('will the date hold', () => {
  it('forecasts_the_handover_on_its_programme_day', () => {
    expect(outlook).toMatchObject({ forecast: 290, baseline: 290, slip: 0 });
  });

  it('names_the_late_milestone_and_the_float_that_takes_it_up', () => {
    expect(outlook.lateMilestone).toEqual({ days: 20, forecast: 32 });
    expect(outlook.floatOfLate).toBeGreaterThan(0);
  });

  it('names_the_work_with_no_float_left', () => {
    expect(outlook.noFloat.map((a) => a.id)).toContain('bla-133');
  });
});
