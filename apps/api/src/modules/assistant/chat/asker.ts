/** Who is asking, and what they may do on the project that is open. */
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';

export interface Asker {
  readonly principal: Principal;
  readonly projectId: string;
  readonly scope: RequestScope & { readonly participantId: string; readonly partyOrgId: string };
}

const first = (list: 'all' | readonly string[] | undefined): string | null =>
  list === undefined || list === 'all' ? null : (list[0] ?? null);

/**
 * Whether the person holds this permission on some record of the project at all, which is what
 * offers a tool. Which records the tool then returns is decided by the module's own read.
 */
export function mayOnProject(
  principal: Principal,
  projectId: string,
  permission: Permission,
): boolean {
  return principal.assignments.some((assignment) => {
    const discipline = first(assignment.disciplines);
    const locationPath = first(assignment.locationPrefixes);
    const resource: ResourceContext = {
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId: principal.orgId,
      assignedOrgId: principal.orgId,
      ...(discipline === null ? {} : { discipline }),
      ...(locationPath === null ? {} : { locationPath }),
    };
    return decide({ principal, permission, resource }).effect === 'allow';
  });
}
