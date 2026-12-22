import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { DISCIPLINE, LOCATION, ORG, PROJECT, TENANT, resource } from './fixtures.js';
import type { Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';
import type { PartyType, Principal, RoleAssignment } from './model.js';
import { validateAssignment } from './validate.js';

/**
 * Every role of the catalogue that carries A3 or A4, read from the generated grants so that a new
 * role is covered without being listed. `"all"` is a choice; an absent or empty list is not.
 */
const conditioned = (Object.keys(ROLE_GRANTS) as RoleId[]).filter((id) =>
  ROLE_GRANTS[id].abac.some((code) => code === 'A3' || code === 'A4'),
);

type Lists = Pick<RoleAssignment, 'disciplines' | 'locationPrefixes'>;

const needs = (role: RoleId, code: string): boolean =>
  (ROLE_GRANTS[role].abac as readonly string[]).includes(code);

const lists = (role: RoleId, value: 'all' | 'list'): Lists => ({
  ...(needs(role, 'A3') ? { disciplines: value === 'all' ? 'all' : [DISCIPLINE] } : {}),
  ...(needs(role, 'A4') ? { locationPrefixes: value === 'all' ? 'all' : [LOCATION] } : {}),
});

function check(role: RoleId, permission: Permission, stored: Lists, record = resource()) {
  const [party] = ROLE_GRANTS[role].parties;
  const principal: Principal = {
    userId: 'user-1',
    tenantId: TENANT,
    orgId: ORG,
    partyType: (party === 'host_tenant' ? 'developer' : (party ?? 'contractor')) as PartyType,
    ...(party === 'host_tenant' ? { hostTenant: true } : {}),
    assignments: [{ roleId: role, scope: { level: 'project', projectId: PROJECT }, ...stored }],
  };
  return decide({ principal, permission, resource: { ...record, createdBy: 'user-1' } });
}

/** A permission the role can use on an ordinary record once its conditions are met. */
function usable(role: RoleId): Permission {
  const permission = ROLE_GRANTS[role].permissions.find(
    (candidate) => check(role, candidate, lists(role, 'list')).effect === 'allow',
  );
  if (permission === undefined) throw new Error(`no usable permission for ${role}`);
  return permission;
}

describe('roles that carry a discipline or location condition', () => {
  it('are the ones that need a stored value', () => {
    expect(conditioned.length).toBeGreaterThanOrEqual(21);
  });

  it.each(conditioned)('%s: "all" reaches a record with no discipline or location', (role) => {
    const bare = resource({ discipline: undefined, locationPath: undefined });

    expect(check(role, usable(role), lists(role, 'all'), bare).effect).toBe('allow');
  });

  it.each(conditioned)('%s: a list reaches only records that carry the value', (role) => {
    const permission = usable(role);
    const elsewhere = resource({ discipline: 'OTHER', locationPath: '/site/b2' });

    expect(check(role, permission, lists(role, 'list'), elsewhere).effect).toBe('deny');
  });

  it.each(conditioned)('%s: without a value it is denied and fails validation', (role) => {
    const assignment: RoleAssignment = {
      roleId: role,
      scope: { level: 'project', projectId: PROJECT },
    };

    expect(check(role, usable(role), {}).effect).toBe('deny');
    expect(validateAssignment(assignment)).not.toEqual([]);
    expect(validateAssignment({ ...assignment, ...lists(role, 'all') })).toEqual([]);
  });

  const both = conditioned.filter((role) => needs(role, 'A3') && needs(role, 'A4'));

  it.each(both)('%s: "all" in one dimension never widens the other', (role) => {
    const permission = usable(role);
    const otherPlace = resource({ locationPath: '/site/b2' });
    const otherDiscipline = resource({ discipline: 'OTHER' });
    const anyDiscipline: Lists = { disciplines: 'all', locationPrefixes: [LOCATION] };
    const anyPlace: Lists = { disciplines: [DISCIPLINE], locationPrefixes: 'all' };

    expect(check(role, permission, anyDiscipline, otherPlace).effect).toBe('deny');
    expect(check(role, permission, anyPlace, otherDiscipline).effect).toBe('deny');
  });
});
