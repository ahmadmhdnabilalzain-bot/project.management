import { decide, PARTY_TYPE_CLASSES, ROLE_GRANTS, type Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { SEED_CATALOGUE } from '../../staff-documents/catalogue.js';
import { SEAT_TIERS } from './org-chart.repository.js';
import { seatResource } from './org-chart.resource.js';

const PROJECT = '0190c7a1-0000-7000-8000-000000000001';

/** Whether some role lets a member of a company of this type change its own seats. */
function holdsSeats(partyTypeId: string): boolean {
  return Object.keys(ROLE_GRANTS).some((roleId) => {
    const principal = {
      tenantId: 't',
      userId: 'u',
      orgId: 'o',
      partyType: PARTY_TYPE_CLASSES[partyTypeId],
      partyTypeId,
      assignments: [
        {
          roleId,
          scope: { level: 'project', projectId: PROJECT },
          disciplines: 'all',
          locationPrefixes: ['/'],
        },
      ],
    } as unknown as Principal;
    const resource = seatResource(principal, PROJECT);
    return decide({ principal, permission: 'position:edit', resource }).effect === 'allow';
  });
}

const seatable = (partyType: string) =>
  SEED_CATALOGUE.staffRoles.some(
    (role) =>
      SEAT_TIERS.some((tier) => tier === role.tier) &&
      (role.partyTypes as readonly string[]).includes(partyType),
  );

/** Record-only, or not working on the site: nobody of these changes a seat. */
const NEVER = [
  'authority',
  'bonding_bank',
  'fm_operator',
  'insurer_broker',
  'manpower_agency',
  'master_developer',
  'supplier',
];

describe('who has seats of their own', () => {
  const types = Object.keys(PARTY_TYPE_CLASSES);

  it('is every party type that works on the site and signs in', () => {
    expect(types.filter((type) => !holdsSeats(type)).sort()).toEqual(NEVER);
  });

  it.each(types.filter(holdsSeats))('gives %s at least one role to seat', (type) => {
    expect(seatable(type)).toBe(true);
  });
});
