import type { ProgressOverview } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { progressBriefSection } from './progress.brief-section.js';

const figures = {
  certifiedBp: 4100,
  claimedBp: 4500,
  plannedBp: 5000,
  svPoints: -900,
  adherenceBp: 8200,
  band: 'late' as const,
};

const read = (overview: Partial<ProgressOverview>) =>
  progressBriefSection({
    overview: () =>
      Promise.resolve({
        asOf: '2027-01-01',
        ...figures,
        weightSetVersion: null,
        baselineVersion: null,
        packages: [],
        ...overview,
      }),
  }).read(
    { principal: {} as Principal, projectId: 'project' },
    { topN: 5, lookAheadDays: 14, now: new Date() },
  );

describe('the progress section of the owner brief', () => {
  it.each([{ weightSetVersion: 1 }, { baselineVersion: 1 }])(
    'holds the project’s figures and no more (%o)',
    async (recorded) => {
      await expect(read(recorded)).resolves.toEqual(figures);
    },
  );

  it('records nothing without weights and without a programme', async () => {
    await expect(read({})).resolves.toBeNull();
  });
});
