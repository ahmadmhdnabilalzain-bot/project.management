/**
 * A blocker has threads (ADR-0020 D3a). Whoever the register shows it to reads them, and nobody
 * else: the same standing and visibility as a read of the blocker.
 */
import type { DiscussableRecordType } from '../../platform/discussions/discussable-records.js';
import { BlockerAccess } from './blocker.access.js';
import type { BlockerRepository } from './blocker.repository.js';
import { mayAnywhere } from './blocker.visibility.js';

export function blockerDiscussion(repository: BlockerRepository): DiscussableRecordType {
  const access = new BlockerAccess(repository);
  return {
    recordType: 'blocker',
    recordClass: 'WSH',
    canView: async (tx, viewer, recordId) => {
      const standing = await access.standing(tx, viewer);
      if (standing === null || !mayAnywhere(viewer, 'blocker:view')) return false;
      const visibility = await access.visibilityFor(tx, viewer, standing);
      const found = await repository.findVisible(tx, viewer.projectId, visibility, [recordId]);
      return found.length > 0;
    },
    raisedBy: (tx, recordId) => repository.raiser(tx, recordId),
  };
}
