import type { DrawingRevision } from '@pm/contracts';
import type { BadgeTone } from '../../components/ui';

/** One vocabulary on every screen: current, superseded, not published (and withdrawn). */
export function revisionState(revision: DrawingRevision, contractPending: boolean) {
  // While a contract revision is awaited, the published one is not one to build from.
  if (revision.container === 'published') return contractPending ? 'preliminary' : 'current';
  if (revision.container !== 'archived') return 'notPublished';
  return revision.archiveReason === 'withdrawn' ? 'withdrawn' : 'superseded';
}

/** Red is left to the warning on an open superseded revision. */
export const revisionTone = (revision: DrawingRevision, contractPending: boolean): BadgeTone => {
  if (revision.container !== 'published') return 'neutral';
  return contractPending ? 'warning' : 'success';
};
