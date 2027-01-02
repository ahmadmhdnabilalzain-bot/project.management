/**
 * Who reads and who writes a delivery (design `docs/design/deliveries-and-site-stock.md` §4). The
 * tables are class WSH, so the database shows every row to the whole project and this module
 * narrows it. A caller outside `deliveryScope` gets 404, never 403.
 *
 * - The client side and the consultants read every delivery and change nothing.
 * - Everyone else reads the deliveries their company recorded or holds the goods of.
 * - Only the company that recorded a delivery changes, receives or cancels it.
 */
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';

export interface DeliveryCaller {
  readonly principal: Principal;
  readonly projectId: string;
}

/** What a repository filters by: one company's own and held goods, or `null` for all of them. */
export type DeliveryScope = { readonly organisationId: string } | null;

/**
 * Who reads the whole project (design section 4): the developer, the PMC and the consultants that
 * supervise it. Every other party reads the deliveries it recorded or holds.
 */
const READS_ALL: ReadonlySet<string> = new Set([
  'developer',
  'pmc',
  'lead_consultant',
  'supervision_consultant',
]);

export function deliveryScope(principal: Principal): DeliveryScope {
  return READS_ALL.has(principal.partyTypeId ?? '') ? null : { organisationId: principal.orgId };
}

/** A delivery has no trade or place of its own that would narrow a person's rights. */
export function deliveryResource(
  principal: Principal,
  projectId: string,
  ownerOrgId: string = principal.orgId,
): ResourceContext {
  const paths = [undefined, ...principal.assignments.flatMap((a) => a.locationPrefixes ?? [])];
  const disciplines = [undefined, ...principal.assignments.flatMap((a) => a.disciplines ?? [])];
  const base = {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId,
    assignedOrgId: ownerOrgId,
    makerUserIds: [],
  };
  return (
    paths
      .flatMap((locationPath) =>
        disciplines.map((discipline) => ({
          ...base,
          ...(locationPath === undefined ? {} : { locationPath }),
          ...(discipline === undefined ? {} : { discipline }),
        })),
      )
      .find(
        (resource) =>
          decide({ principal, permission: 'delivery:view', resource }).effect === 'allow',
      ) ?? base
  );
}

export function may(
  { principal, projectId }: DeliveryCaller,
  permission: Permission,
  ownerOrgId: string = principal.orgId,
): boolean {
  const resource = deliveryResource(principal, projectId, ownerOrgId);
  return decide({ principal, permission, resource }).effect === 'allow';
}

/** Writes are the recording company's (design section 4), whatever its roles say elsewhere. */
export function mayChange(caller: DeliveryCaller, ownerOrgId: string): boolean {
  return ownerOrgId === caller.principal.orgId && may(caller, 'delivery:edit', ownerOrgId);
}
