import { NO_CANDIDATES, type SearchSource } from '../../platform/search/index.js';
import { BlockerAccess } from './blocker.access.js';
import type { BlockerRepository } from './blocker.repository.js';

/**
 * Blockers in search: the register's own reach decides, and the words are the ones the record's
 * page shows, its title, description and history.
 */
export function blockerSearchSource(repository: BlockerRepository): SearchSource {
  const access = new BlockerAccess(repository);
  return {
    kind: 'blocker',
    recordType: 'blocker',
    find: async (tx, viewer, match) => {
      const { projectId } = viewer;
      const standing = await access.standing(tx, viewer);
      if (standing === null) return NO_CANDIDATES;
      const visibility = await access.visibilityFor(tx, viewer, standing);
      return {
        ids: await repository.matchingIds(tx, projectId, visibility, match),
        read: async (ids) => {
          const seen = await repository.findVisible(tx, projectId, visibility, ids);
          if (seen.length === 0) return [];
          const history = await repository.notes(
            tx,
            seen.map((blocker) => blocker.id),
          );
          const notes = Map.groupBy(history, (row) => row.blockerId);
          return seen.map((blocker) => ({
            id: blocker.id,
            reference: blocker.ref,
            titleEn: blocker.titleEn,
            titleAr: blocker.titleAr,
            body: [
              blocker.description,
              ...(notes.get(blocker.id) ?? []).map((row) => row.note),
            ],
            updatedAt: blocker.updatedAt,
          }));
        },
      };
    },
  };
}
