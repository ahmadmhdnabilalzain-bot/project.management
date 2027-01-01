import type { Principal } from '@pm/policy';

/**
 * Who decides a charge where there is no contract: the developer appoints a nominated
 * subcontractor, and the contractor that answers appoints a domestic one.
 */
export const appoints = (
  principal: Principal,
  partyTypes: readonly string[],
  ncr: { readonly respondingOrgId: string | null },
): boolean =>
  partyTypes.includes('nominated_subcontractor')
    ? principal.partyType === 'developer'
    : partyTypes.includes('domestic_subcontractor') && principal.orgId === ncr.respondingOrgId;
