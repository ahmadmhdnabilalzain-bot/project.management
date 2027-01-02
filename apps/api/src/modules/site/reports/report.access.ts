import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';

/** Where a report stands: whose it is, and the place it covers when it is not the whole site. */
export interface ReportPlacement {
  readonly ownerOrgId: string;
  readonly locationPath?: string;
  readonly createdBy?: string;
}

/**
 * A report covers every trade, so a limit by discipline does not count for it; its lines carry
 * theirs. One of the whole site belongs to no area either. One of a level or a zone is judged by its
 * place, so a role limited to other places has no part in it (`TYPES_WITHOUT_DIMENSIONS`).
 */
/**
 * What a report, and a file on it, has of a trade and an area: the one place that says it, for the
 * routes, the approval engine and the files alike.
 */
export const reportDimensions = (locationPath: string | null | undefined) =>
  locationPath == null
    ? ({ dimensions: 'none' } as const)
    : ({ dimensions: 'no_discipline', locationPath } as const);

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
    ...reportDimensions(locationPath),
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

/**
 * A line of work has a place and, where it says so, a discipline: both limits count for it. One that
 * names no discipline is nobody's who is limited by one. A line already there keeps its author, for
 * a role limited to its own records; a new one is the caller's.
 */
export const mayOnLine = (
  principal: Principal,
  projectId: string,
  line: {
    ownerOrgId: string;
    locationPath: string;
    disciplineCode?: string | null | undefined;
    createdBy?: string | null;
  },
): boolean =>
  decide({
    principal,
    permission: 'dsr:edit',
    resource: {
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId: line.ownerOrgId,
      resourceType: 'daily_site_report',
      // A line whose author is gone is nobody's own.
      createdBy: line.createdBy === undefined ? principal.userId : (line.createdBy ?? ''),
      locationPath: line.locationPath,
      ...(line.disciplineCode ? { discipline: line.disciplineCode } : {}),
    },
  }).effect === 'allow';
