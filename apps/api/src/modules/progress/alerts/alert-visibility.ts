import type { LeafVisibility } from '../progress.resource.js';
import type { SubjectType } from './alert.repository.js';

/**
 * Who may read an alert (design §4.3, A2), in one place for the list and the notifications: an
 * alert of an activity follows the activity; one of a milestone or of the whole project is for
 * those who see every activity of the project.
 */
export function alertVisibility(
  mayViewLeaf: LeafVisibility,
  leafIds: readonly string[],
): (subject: { readonly subjectType: SubjectType; readonly subjectId: string }) => boolean {
  const known = new Set(leafIds);
  const seesAll = leafIds.every((id) => mayViewLeaf(id));
  return ({ subjectType, subjectId }) =>
    subjectType === 'leaf' ? known.has(subjectId) && mayViewLeaf(subjectId) : seesAll;
}
