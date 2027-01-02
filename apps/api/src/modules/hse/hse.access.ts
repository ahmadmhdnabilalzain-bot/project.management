/**
 * Who may do what with a site safety record. Such a record has a company and a place but no trade,
 * so a role that is limited to trades is asked under each of its own.
 */
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';

export interface Judged {
  readonly ownerOrgId: string;
  readonly locationPath: string | null;
}

function readings(principal: Principal, projectId: string, record: Judged) {
  const base: ResourceContext = {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: record.ownerOrgId,
    // Which companies reach a permit is settled by `canSee`; the policy narrows by place.
    assignedOrgId: principal.orgId,
    // Maker-checker on issue and authorise is the engine's and the database's.
    makerUserIds: [],
    ...(record.locationPath === null ? {} : { locationPath: record.locationPath }),
  };
  const disciplines = principal.assignments.flatMap((a) =>
    a.disciplines === 'all' ? [] : (a.disciplines ?? []),
  );
  const all: [ResourceContext, ...ResourceContext[]] = [
    base,
    ...disciplines.map((discipline) => ({ ...base, discipline })),
  ];
  return all;
}

export const may = (
  principal: Principal,
  projectId: string,
  permission: Permission,
  record: Judged,
): boolean =>
  readings(principal, projectId, record).some(
    (resource) => decide({ principal, permission, resource }).effect === 'allow',
  );

/**
 * The reading under which the caller holds every one of `permissions` on this record: what a
 * policy that takes one resource, such as the one for files, is handed.
 */
export function readingFor(
  principal: Principal,
  projectId: string,
  record: Judged,
  permissions: readonly Permission[],
): ResourceContext {
  const all = readings(principal, projectId, record);
  const holds = (resource: ResourceContext) =>
    permissions.every(
      (permission) => decide({ principal, permission, resource }).effect === 'allow',
    );
  // None: the first reading, under which the policy then refuses.
  return all.find(holds) ?? all[0];
}

/** For a route that names no record: may the caller do this anywhere in the project. */
export function anywhereResource(
  principal: Principal,
  projectId: string,
  permission: Permission,
): ResourceContext {
  const paths = [undefined, ...principal.assignments.flatMap((a) => a.locationPrefixes ?? [])];
  const candidates = paths.flatMap((locationPath) =>
    readings(principal, projectId, {
      ownerOrgId: principal.orgId,
      locationPath: locationPath ?? null,
    }),
  );
  const allowed = candidates.find(
    (resource) => decide({ principal, permission, resource }).effect === 'allow',
  );
  return (
    allowed ??
    readings(principal, projectId, { ownerOrgId: principal.orgId, locationPath: null })[0]
  );
}

/** For a command that names nothing yet: may the caller do this anywhere in the project. */
export function mayAnywhere(
  principal: Principal,
  projectId: string,
  permission: Permission,
): boolean {
  const places = principal.assignments.flatMap((a) =>
    a.locationPrefixes === 'all' ? [] : (a.locationPrefixes ?? []),
  );
  return [null, ...places].some((locationPath) =>
    may(principal, projectId, permission, { ownerOrgId: principal.orgId, locationPath }),
  );
}
