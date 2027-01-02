/**
 * Who reads the roster. It imports the policy alone, so that the module's index can offer it to
 * other modules without drawing the request guards into them.
 */
import { decide, type Principal, type ResourceContext } from '@pm/policy';

/** The roster a caller reaches: the project's, with the caller's own organisation as the holder. */
export const ownRoster = (principal: Principal, projectId: string): ResourceContext => ({
  tenantId: principal.tenantId,
  projectId,
  ownerOrgId: principal.orgId,
});

/** Judged as the roster's routes judge it: for a module that shows a worker's name elsewhere. */
export const mayReadRoster = (principal: Principal, projectId: string): boolean =>
  decide({ principal, permission: 'worker:view', resource: ownRoster(principal, projectId) })
    .effect === 'allow';
