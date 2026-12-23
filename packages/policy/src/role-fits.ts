import { partyOk } from './decision-rules.js';
import type { PartyType } from './model.js';
import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';

/**
 * Whether a role can be held by a person of this kind of company: a role the company's class
 * can never use would be stored and grant nothing, or hand a class a role meant for another.
 */
export function roleFitsParty(
  roleId: RoleId,
  company: { readonly partyClass: PartyType; readonly isHost: boolean },
): boolean {
  return partyOk(ROLE_GRANTS[roleId], {
    userId: '',
    tenantId: '',
    orgId: '',
    partyType: company.partyClass,
    ...(company.isHost ? { hostTenant: true } : {}),
    assignments: [],
  });
}
