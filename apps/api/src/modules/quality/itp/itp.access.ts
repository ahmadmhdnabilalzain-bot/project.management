/**
 * Who sees and changes an inspection and test plan (design `docs/design/04-itp.md` §3). The tables
 * are class WSH, so the database shows every row to the whole project and this module narrows it:
 *
 * - the contractor that wrote the plan always;
 * - the main consultants from the first time it was sent;
 * - the client side once it is approved;
 * - another contractor never.
 *
 * A plan belongs to a work package and names no place. So a person limited to places reads the
 * plans of their trades, and writes or approves none: the approval engine decides the same way.
 */
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';

export interface ItpAttributes {
  readonly status: string;
  readonly submittedAt: Date | null;
  readonly ownerOrgId: string;
  readonly disciplineCode: string;
  readonly createdBy: string;
}

type Judged = Pick<ItpAttributes, 'ownerOrgId' | 'disciplineCode' | 'createdBy'>;

const MAIN_CONSULTANTS: ReadonlySet<string> = new Set([
  'lead_consultant',
  'supervision_consultant',
]);
const APPROVED: ReadonlySet<string> = new Set(['approved', 'active', 'closed']);

function resourceOf(principal: Principal, projectId: string, plan: Judged): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: plan.ownerOrgId,
    assignedOrgId: principal.orgId,
    discipline: plan.disciplineCode,
    makerUserIds: [plan.createdBy],
  };
}

/** Writing and deciding: fails closed for a role limited to places. */
export const mayActOnItp = (
  principal: Principal,
  projectId: string,
  permission: Permission,
  plan: Judged,
): boolean =>
  decide({ principal, permission, resource: resourceOf(principal, projectId, plan) }).effect ===
  'allow';

/** Reading: the trade limit counts, the limit by place does not. */
export function mayReadTrade(principal: Principal, projectId: string, plan: Judged): boolean {
  const resource = resourceOf(principal, projectId, plan);
  const places = [undefined, ...principal.assignments.flatMap((a) => a.locationPrefixes ?? [])];
  return places.some(
    (locationPath) =>
      decide({
        principal,
        permission: 'itp:view',
        resource: locationPath === undefined ? resource : { ...resource, locationPath },
      }).effect === 'allow',
  );
}

/** Which plans of other companies the caller's side reads, by how far they have come. */
export interface ItpSide {
  readonly organisationId: string;
  readonly mainConsultant: boolean;
  readonly clientSide: boolean;
}

export const itpSideOf = (principal: Principal): ItpSide => ({
  organisationId: principal.orgId,
  mainConsultant: MAIN_CONSULTANTS.has(principal.partyTypeId ?? ''),
  clientSide: principal.partyType === 'developer',
});

export function seesItp(principal: Principal, projectId: string, plan: ItpAttributes): boolean {
  if (!mayReadTrade(principal, projectId, plan)) return false;
  const side = itpSideOf(principal);
  return (
    plan.ownerOrgId === side.organisationId ||
    (side.mainConsultant && plan.submittedAt !== null) ||
    (side.clientSide && APPROVED.has(plan.status))
  );
}
