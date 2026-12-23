import { PARTY_TYPES, partyClassOf } from '@pm/contracts';
import { companyRolesFor, type CompanySeat } from '@pm/policy';
import type { StoredCompanyGrant } from '../repositories/participation.repository.js';

/**
 * The one place that turns a stored grant into what the policy judges. An unknown party type is
 * left out, and a company with no type left can do nothing.
 */
export function companySeatFor(
  who: { readonly tenantId: string; readonly userId: string; readonly organisationId: string },
  grant: StoredCompanyGrant,
): CompanySeat {
  return {
    tenantId: who.tenantId,
    userId: who.userId,
    orgId: who.organisationId,
    hostTenant: grant.tenantOwned,
    partyTypes: PARTY_TYPES.filter((type) => grant.partyTypes.includes(type)).map((id) => ({
      id,
      class: partyClassOf(id),
    })),
    roles: companyRolesFor(grant.tenantOwned, grant.roleKeys),
    ...(grant.suspended ? { suspended: true } : {}),
  };
}
