import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';

/** Where a report stands: whose it is, and the place it covers when it is not the whole site. */
export interface ReportPlacement {
  readonly ownerOrgId: string;
  readonly locationPath?: string;
  readonly createdBy?: string;
}

/**
 * A report of the whole site belongs to no area, and says so (`TYPES_WITHOUT_DIMENSIONS`). One of a
 * level or a zone is judged by its place, so a role limited to other places has no part in it.
 */
export function reportContext(
  principal: Principal,
  projectId: string,
  { ownerOrgId, locationPath, createdBy }: ReportPlacement,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId,
    resourceType: 'daily_site_report',
    createdBy: createdBy ?? principal.userId,
    ...(locationPath === undefined ? { dimensions: 'none' } : { locationPath }),
  };
}

export const mayOnReport = (
  principal: Principal,
  permission: Permission,
  projectId: string,
  placement: ReportPlacement,
): boolean =>
  decide({ principal, permission, resource: reportContext(principal, projectId, placement) })
    .effect === 'allow';
