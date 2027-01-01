import type { Principal } from '@pm/policy';
import type { LeafVisibility } from '../progress.resource.js';
import type { SubjectType } from './alert.repository.js';

const CONSULTANTS: ReadonlySet<string> = new Set([
  'lead_consultant',
  'mep_consultant',
  'design_subconsultant',
  'supervision_consultant',
]);

/**
 * A consultant whose roles are limited to disciplines. A milestone carries no discipline, so its
 * alerts are theirs too when they take part in the project.
 */
const isDisciplineLimitedConsultant = ({ partyTypeId, assignments }: Principal): boolean =>
  CONSULTANTS.has(partyTypeId ?? '') &&
  assignments.length > 0 &&
  assignments.every(({ disciplines }) => disciplines !== 'all' && (disciplines?.length ?? 0) > 0);

/**
 * Who may read an alert (design §4.3, A2), in one place for the list and the notifications: an
 * alert of an activity follows the activity; one of a milestone or of the whole project is for
 * those who see every activity of the project, and milestones also for the consultant above.
 */
export function alertVisibility(
  principal: Principal,
  mayViewLeaf: LeafVisibility,
  leafIds: readonly string[],
): (subject: { readonly subjectType: SubjectType; readonly subjectId: string }) => boolean {
  const known = new Set(leafIds);
  const seesAll = leafIds.every((id) => mayViewLeaf(id));
  const seesMilestones = seesAll || isDisciplineLimitedConsultant(principal);
  return ({ subjectType, subjectId }) => {
    if (subjectType === 'leaf') return known.has(subjectId) && mayViewLeaf(subjectId);
    return subjectType === 'milestone' ? seesMilestones : seesAll;
  };
}
