/**
 * RULINGS 15: a permission under a party ceiling is refused when the party type or class is
 * missing or unknown. Only the built-in host-tenant roles stand outside the ceilings.
 */
import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, principal, resource } from './fixtures.js';
import { PARTY_CEILING_RESOURCES, type Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';
import { type PartyType, ReasonCode } from './model.js';

const covered = (permission: string) =>
  PARTY_CEILING_RESOURCES.includes(permission.split(':')[0] ?? '');

/** Every role with the ceiling-covered permissions it is allowed, for this principal. */
const reached = (partyType: PartyType, partyTypeId: string | undefined) =>
  ROLE_IDS.flatMap((id) =>
    ROLE_GRANTS[id].permissions.filter(covered).flatMap((permission: Permission) => {
      const effect = decide({
        principal: principal([assignment(id, { scope: { level: 'tenant' } })], partyType, {
          partyTypeId,
          hostTenant: false,
        }),
        permission,
        resource: resource(),
      }).effect;
      return effect === 'allow' ? [`${id}: ${permission}`] : [];
    }),
  );

describe('a party the engine cannot place', () => {
  it.each(['developer', 'consultant', 'contractor', 'subcontractor'] as const)(
    'a %s without a type reaches nothing under a ceiling',
    (partyType) => {
      expect(reached(partyType, undefined)).toEqual([]);
    },
  );

  it.each(['third_party', 'other'] as const)(
    'the class %s reaches nothing under a ceiling',
    (partyType) => {
      expect(reached(partyType, undefined)).toEqual([]);
      expect(reached(partyType, 'main_contractor')).toEqual([]);
    },
  );

  it('says which is missing', () => {
    const decideFor = (partyType: PartyType) =>
      decide({
        principal: principal([assignment('site_engineer')], partyType, { partyTypeId: undefined }),
        permission: 'rfi:view',
        resource: resource(),
      }).reason;

    expect(decideFor('contractor')).toBe(ReasonCode.PartyTypeRequired);
  });
});

describe('the contract value (RULINGS 15)', () => {
  const holders = ROLE_IDS.filter((id) =>
    (ROLE_GRANTS[id].permissions as readonly string[]).includes('contract:view_value'),
  );

  it('is held by these roles only', () => {
    // Client portal: the director and finance. Contractor portal: the commercial roles. None for a consultant.
    expect(Object.fromEntries(holders.map((id) => [id, ROLE_GRANTS[id].parties]))).toEqual({
      project_director: ['developer'],
      developer_finance: ['developer'],
      project_manager: ['contractor'],
      quantity_surveyor: ['contractor'],
      commercial_manager: ['contractor'],
    });
  });

  it.each(['lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant'])(
    'is out of reach of a %s with any role',
    (partyTypeId) => {
      const hits = ROLE_IDS.filter(
        (id) =>
          decide({
            principal: principal([assignment(id, { scope: { level: 'tenant' } })], 'consultant', {
              partyTypeId,
              hostTenant: true,
            }),
            permission: 'contract:view_value',
            resource: resource(),
          }).effect === 'allow',
      );

      expect(hits).toEqual([]);
    },
  );
});
