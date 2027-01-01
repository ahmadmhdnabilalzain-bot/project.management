import type { BriefSectionSource } from '../../platform/briefs/brief-sections.js';
import type { ProgressReadService } from './progress-read.service.js';

/** "Progress against handover": the project's live figures, certified first. */
export function progressBriefSection(
  reads: Pick<ProgressReadService, 'overview'>,
): BriefSectionSource<'progress'> {
  return {
    id: 'progress',
    permission: 'progress:view',
    read: async ({ principal, projectId }) => {
      const overview = await reads.overview(principal, projectId, undefined);
      // With no weights and no programme every figure is a zero that means nothing.
      if (overview.weightSetVersion === null && overview.baselineVersion === null) return null;
      const { certifiedBp, claimedBp, plannedBp, svPoints, adherenceBp, band } = overview;
      return { certifiedBp, claimedBp, plannedBp, svPoints, adherenceBp, band };
    },
  };
}
