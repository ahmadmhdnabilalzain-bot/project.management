import type { Principal, RoleAssignment } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { seesSnag, snagReachOf } from './snag.access.js';

const PROJECT = '00000000-0000-4000-8000-000000000001';

function principal(assignment: Partial<RoleAssignment>): Principal {
  return {
    userId: 'u1',
    tenantId: 't1',
    orgId: 'o1',
    partyType: 'contractor',
    partyTypeId: 'main_contractor',
    assignments: [
      {
        roleId: 'site_engineer',
        scope: { level: 'project', projectId: PROJECT },
        disciplines: 'all',
        locationPrefixes: 'all',
        ...assignment,
      },
    ],
  };
}

const places = [
  { id: 'north', path: '/B1/north' },
  { id: 'south', path: '/B1/south' },
];

const snag = { ownerOrgId: 'o2', disciplineCode: 'CIVIL', locationPath: '/B1/north' };

describe('what a reader of snags reaches', () => {
  it('is another company’s snag too: snags are worksheet records', () => {
    expect(seesSnag(principal({}), PROJECT, snag)).toBe(true);
  });

  it('is the trades and places of the reader’s roles, the same in the list as one by one', () => {
    const reader = principal({ disciplines: ['CIVIL'], locationPrefixes: ['/B1/north'] });
    const reach = snagReachOf(reader, PROJECT, places);
    expect(reach.own.get('CIVIL')).toEqual(['north']);
    expect(reach.other).toEqual([]);
    for (const [disciplineCode, place] of [
      ['CIVIL', places[0]],
      ['CIVIL', places[1]],
      ['ELEC', places[0]],
    ] as const) {
      const listed = (reach.own.get(disciplineCode) ?? reach.other).includes(place?.id ?? '');
      const single = seesSnag(reader, PROJECT, {
        ...snag,
        disciplineCode,
        locationPath: place?.path ?? null,
      });
      expect(listed).toBe(single);
    }
  });

  it('is nothing for a role of another project', () => {
    const elsewhere = principal({ scope: { level: 'project', projectId: 'p2' } });
    expect(seesSnag(elsewhere, PROJECT, snag)).toBe(false);
    expect(snagReachOf(elsewhere, PROJECT, places).other).toEqual([]);
  });
});
