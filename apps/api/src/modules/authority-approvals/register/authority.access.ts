/**
 * Who may do what on the register. The permissions come from `@pm/policy`; which company acts comes
 * from the session. The rules are those of design §3.1, in one place.
 */
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../../platform/authz/index.js';

export interface Caller {
  readonly principal: Principal;
  readonly projectId: string;
}

/**
 * The register, its visits and their penalties are judged for the whole project (RULINGS §15, the
 * list in `@pm/policy`), so a seat limited to a trade or a place reaches them all, although a visit
 * names a place. The caller's own company stands as its owner.
 */
export function registerResource(principal: Principal, projectId: string): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    makerUserIds: [],
    resourceType: 'authority_requirement',
    dimensions: 'none',
  };
}

export const may = ({ principal, projectId }: Caller, permission: Permission): boolean =>
  decide({ principal, permission, resource: registerResource(principal, projectId) }).effect ===
  'allow';

/**
 * A senior seat of the hosting organisation (L-043): sets the facts and the obtainers. The host is a
 * developer or a consultant (L-084) and `project:edit` is held on a seat only by a contractor, so
 * the right to approve or accept an authority item marks the seat.
 */
export const isHostOfficer = (caller: Caller): boolean =>
  caller.principal.hostTenant === true && (may(caller, 'noc:approve') || may(caller, 'noc:accept'));

const isMainContractor = ({ principal }: Caller): boolean =>
  principal.partyTypeId === 'main_contractor';

/** May this company file the certificate of an item (design §2.4, "The upload rule"). */
export const isResponsibleParty = (caller: Caller, obtainedByOrgId: string | null): boolean =>
  caller.principal.hostTenant === true ||
  isMainContractor(caller) ||
  obtainedByOrgId === caller.principal.orgId;

/**
 * May this seat file certificates at all. Whether its company may is `isResponsibleParty`. Who
 * checks a certificate is a different person from who filed it, whatever their roles.
 */
export const mayFile = (caller: Caller): boolean => may(caller, 'noc:create');

/**
 * Two people stand behind every accepted certificate: whoever filed it and whoever put the file
 * there are not the one accepting. The file has passed the virus scan.
 */
export const mayAcceptFile = (
  caller: Caller,
  file: {
    readonly uploadedByUserId: string;
    readonly fileSuppliedByUserId: string;
    readonly fileStatus: string;
  },
): boolean =>
  may(caller, 'noc:accept') &&
  file.uploadedByUserId !== caller.principal.userId &&
  file.fileSuppliedByUserId !== caller.principal.userId &&
  file.fileStatus === 'clean';

/** The same for the report of a passed visit: never by whoever recorded the result. */
export const mayAcceptReport = (
  caller: Caller,
  report: { readonly recordedByUserId: string; readonly fileSuppliedByUserId: string },
): boolean =>
  mayAcceptFile(caller, {
    uploadedByUserId: report.recordedByUserId,
    fileSuppliedByUserId: report.fileSuppliedByUserId,
    fileStatus: 'clean',
  });

/** A senior seat of the host, or a member of the obtaining company who may edit approvals. */
export const speaksFor = (caller: Caller, obtainedByOrgId: string | null): boolean =>
  isHostOfficer(caller) || (obtainedByOrgId === caller.principal.orgId && may(caller, 'noc:edit'));

/**
 * May this caller say whether the item applies. The obtaining company answers an open question and
 * may say "it applies". Dropping an item that is already settled as applying takes it off a gate,
 * so that is the host officer's alone (or a waiver, which the developer decides).
 */
export const mayAnswer = (
  caller: Caller,
  item: { readonly obtainedByOrgId: string | null; readonly applicability: string },
  answer: 'applies' | 'not_applicable',
): boolean =>
  speaksFor(caller, item.obtainedByOrgId) &&
  (answer === 'applies' || item.applicability !== 'applies' || isHostOfficer(caller));

/** No route here names a trade or a place, so every route asks about the same resource. */
export const registerRoute: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  return principal === undefined || !projectId.success
    ? undefined
    : registerResource(principal, projectId.data);
};
