import { PARTY_TYPES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { portalOf, PORTALS } from './portal';

describe('the portal of a party', () => {
  it.each([
    ['developer', 'client'],
    ['pmc', 'client'],
    ['cost_consultant', 'client'],
    ['lead_consultant', 'consultant'],
    ['mep_consultant', 'consultant'],
    ['design_subconsultant', 'consultant'],
    ['supervision_consultant', 'consultant'],
    ['main_contractor', 'contractor'],
    ['enabling_contractor', 'contractor'],
  ])('puts_%s_in_the_%s_portal', (partyType, portal) => {
    expect(portalOf(partyType)).toBe(portal);
  });

  it('gives_no_portal_to_any_other_party', () => {
    const withPortal = PARTY_TYPES.filter((type) => portalOf(type) !== undefined);

    expect(withPortal).toHaveLength(9);
    expect(portalOf('not_a_party')).toBeUndefined();
  });

  it('has_three_portals', () => {
    expect(PORTALS).toEqual(['client', 'consultant', 'contractor']);
  });
});
