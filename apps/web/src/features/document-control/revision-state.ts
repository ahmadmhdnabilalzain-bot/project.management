import type { DrawingRevision } from '@pm/contracts';
import type { BadgeTone } from '../../components/ui';

/** One vocabulary on every screen: current, superseded, not published (and withdrawn). */
export function revisionState(revision: DrawingRevision) {
  if (revision.container === 'published') return 'current';
  if (revision.container !== 'archived') return 'notPublished';
  return revision.archiveReason === 'withdrawn' ? 'withdrawn' : 'superseded';
}

/** Red is left to the warning on an open superseded revision. */
export const revisionTone = (revision: DrawingRevision): BadgeTone =>
  revision.container === 'published' ? 'success' : 'neutral';
