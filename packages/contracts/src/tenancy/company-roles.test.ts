import { COMPANY_APPOINTED_ROLE_IDS, companyRoleFitsParty } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { appointableRoles, APPOINTED_ROLES } from './company-roles.js';
import { PARTY_TYPE_CATALOGUE, PARTY_TYPES, partyClassOf } from './party-catalogue.js';

const signsIn = PARTY_TYPES.filter((type) =>
  PARTY_TYPE_CATALOGUE[type].accessModes.some((mode) => mode !== 'record_only'),
);

describe('the roles a company gives its people', () => {
  it('are the appointed roles of the policy, in its order', () => {
    expect(APPOINTED_ROLES).toEqual(COMPANY_APPOINTED_ROLE_IDS);
  });

  it.each(signsIn)('fit a %s exactly where the policy says they do', (type) => {
    const party = [{ id: type, class: partyClassOf(type) }];
    expect(appointableRoles([type])).toEqual(
      COMPANY_APPOINTED_ROLE_IDS.filter((role) => companyRoleFitsParty(role, party)),
    );
  });

  it('do not count a part that signs nobody in, and need every part that does', () => {
    const recordOnly = PARTY_TYPES.filter((type) => !signsIn.includes(type));
    expect(recordOnly.length).toBeGreaterThan(0);
    expect(appointableRoles(recordOnly)).toEqual([]);
    expect(appointableRoles(['main_contractor', ...recordOnly])).toEqual(
      appointableRoles(['main_contractor']),
    );
    expect(appointableRoles(['main_contractor', 'developer'])).toEqual(['tax_officer']);
  });
});
