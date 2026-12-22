import { decide } from './decide.js';
import type { Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';
import type { PartyType, Principal, ResourceContext, RoleAssignment } from './model.js';

export const TENANT = 'tenant-1';
export const PROJECT = 'project-1';
export const ORG = 'org-contractor';

/** Default A3 discipline and A4 location of fixtures: roles carrying A3 or A4 need a list. */
export const DISCIPLINE = 'GEN';
export const LOCATION = '/site/b1';

/** Builds a project-scope assignment; roles carrying A3 or A4 get matching lists unless overridden. */
export function assignment(roleId: RoleId, extra: Partial<RoleAssignment> = {}): RoleAssignment {
  const abac: readonly string[] = Object.hasOwn(ROLE_GRANTS, roleId)
    ? ROLE_GRANTS[roleId].abac
    : [];
  return {
    roleId,
    scope: { level: 'project', projectId: PROJECT },
    ...(abac.includes('A3') ? { disciplines: [DISCIPLINE] } : {}),
    ...(abac.includes('A4') ? { locationPrefixes: [LOCATION] } : {}),
    ...extra,
  };
}

export function principal(
  assignments: readonly RoleAssignment[],
  partyType: PartyType = 'contractor',
  extra: Loose<Principal> = {},
): Principal {
  return withoutUndefined<Principal>({
    userId: 'user-1',
    tenantId: TENANT,
    orgId: ORG,
    partyType,
    partyTypeId: TYPE_OF_CLASS[partyType],
    assignments,
    ...extra,
  });
}

/** The type spec 01 3.7 does not narrow, per class. A class without one gets no type. */
const TYPE_OF_CLASS: Readonly<Partial<Record<PartyType, string>>> = {
  developer: 'developer',
  consultant: 'lead_consultant',
  contractor: 'main_contractor',
  subcontractor: 'nominated_subcontractor',
  supplier: 'supplier',
  verifier: 'commissioning_agent',
};

type Loose<T> = { [K in keyof T]?: T[K] | undefined };

/** A key given as `undefined` is removed, to model a missing attribute. */
const withoutUndefined = <T>(value: Loose<T>): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

/** Builds a resource; see `withoutUndefined`. */
export function resource(extra: Loose<ResourceContext> = {}): ResourceContext {
  const merged: Loose<ResourceContext> = {
    tenantId: TENANT,
    projectId: PROJECT,
    ownerOrgId: ORG,
    discipline: DISCIPLINE,
    locationPath: LOCATION,
    ...extra,
  };
  return withoutUndefined<ResourceContext>(merged);
}

/** Runs `decide` for one principal, permission and resource. */
export const run = (
  p: Principal,
  permission: Permission,
  r: ResourceContext = resource(),
  provisionalPartyScope = false,
) => decide({ principal: p, permission, resource: r, options: { provisionalPartyScope } });
