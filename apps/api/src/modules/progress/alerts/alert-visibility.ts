import { decide, type Principal } from '@pm/policy';
import { planResourceOf } from '../plan.resource.js';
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

/** The question `GET .../milestones` asks, so that an alert never shows more than that list. */
export function mayViewMilestones(
  principal: Principal,
  projectId: string,
  mainContractors: readonly string[],
): boolean {
  const [first] = mainContractors;
  if (first === undefined) return false;
  const owner = mainContractors.includes(principal.orgId) ? principal.orgId : first;
  const resource = planResourceOf(principal.tenantId, projectId, owner, 'milestone');
  return decide({ principal, permission: 'milestone:view', resource }).effect === 'allow';
}

export interface AlertViewer {
  readonly principal: Principal;
  readonly mayViewLeaf: LeafVisibility;
  /** From {@link mayViewMilestones}. */
  readonly mayViewMilestones: boolean;
}

/**
 * Who may read an alert (design §4.3, A2), in one place for the list and the notifications: an
 * alert of an activity follows the activity. One of the whole project is for those who see every
 * activity of it; one of a milestone is for those of them who may read milestones, and for a
 * consultant limited to disciplines who may.
 */
export function alertVisibility(
  { principal, mayViewLeaf, mayViewMilestones: readsMilestones }: AlertViewer,
  leafIds: readonly string[],
): (subject: { readonly subjectType: SubjectType; readonly subjectId: string }) => boolean {
  const known = new Set(leafIds);
  const seesAll = leafIds.every((id) => mayViewLeaf(id));
  const seesMilestones = readsMilestones && (seesAll || isDisciplineLimitedConsultant(principal));
  return ({ subjectType, subjectId }) => {
    if (subjectType === 'leaf') return known.has(subjectId) && mayViewLeaf(subjectId);
    return subjectType === 'milestone' ? seesMilestones : seesAll;
  };
}
