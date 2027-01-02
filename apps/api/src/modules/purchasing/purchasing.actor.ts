import { decide, type Permission } from '@pm/policy';
import type { RequestPrincipal, ResourceResolver } from '../../platform/authz/index.js';
import { getRequestPrincipal } from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';

/** A person acting for one company on one project. */
export interface Buyer {
  readonly principal: RequestPrincipal;
  readonly projectId: string;
}

/** Row security then shows this company's rows and no others (PU-1). */
export const buyerScope = ({ principal, projectId }: Buyer): RequestScope => ({
  tenantId: principal.tenantId,
  projectId,
  partyOrgId: principal.orgId,
});

export const may = ({ principal, projectId }: Buyer, permission: Permission): boolean =>
  decide({
    principal,
    permission,
    resource: { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId },
  }).effect === 'allow';

/** PU-5: prices go only to those who prepare or approve orders. */
export const seesPrices = (buyer: Buyer): boolean =>
  may(buyer, 'po:create') || may(buyer, 'po:approve');

/** The approver's note on a supplier goes to those who may see suppliers or work with prices. */
export const seesSupplierNotes = (buyer: Buyer): boolean =>
  may(buyer, 'vendor:view') || seesPrices(buyer);

/** Every purchasing route reaches the caller's own company's rows only. */
export const purchasingResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) return undefined;
  return { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
};
