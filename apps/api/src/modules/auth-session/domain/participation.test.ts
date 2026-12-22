import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type Participation, principalFor } from './participation.js';

const ids = {
  tenantId: randomUUID(),
  userId: randomUUID(),
  projectId: randomUUID(),
  participantId: randomUUID(),
  organisationId: randomUUID(),
};

const participation = (overrides: Partial<Participation> = {}): Participation => ({
  ...ids,
  partyType: 'contractor',
  participantStatus: 'active',
  membershipStatus: 'active',
  roles: [{ roleKey: 'project_manager', abacConditions: {} }],
  ...overrides,
});

describe('principalFor', () => {
  it('builds the principal and the request scope from a seat', () => {
    expect(principalFor(participation())).toEqual({
      principal: {
        userId: ids.userId,
        tenantId: ids.tenantId,
        orgId: ids.organisationId,
        partyType: 'contractor',
        assignments: [
          { roleId: 'project_manager', scope: { level: 'project', projectId: ids.projectId } },
        ],
      },
      scope: {
        tenantId: ids.tenantId,
        projectId: ids.projectId,
        partyOrgId: ids.organisationId,
        participantId: ids.participantId,
        principalKeys: [`user:${ids.userId}`, `participant:${ids.participantId}`],
      },
      ignoredRoles: [],
    });
  });

  it.each([
    ['an invited participant', { participantStatus: 'invited' }],
    ['a suspended participant', { participantStatus: 'suspended' }],
    ['a removed participant', { participantStatus: 'removed' }],
    ['an inactive membership', { membershipStatus: 'inactive' }],
    ['no membership', { membershipStatus: null }],
    ['a subcontractor, which has no login', { partyType: 'subcontractor' }],
    ['a supplier, which has no login', { partyType: 'supplier' }],
    ['a party type this code does not know', { partyType: 'owner' }],
  ])('gives nothing for %s', (_label, overrides) => {
    expect(principalFor(participation(overrides))).toBeNull();
  });

  it.each([
    ['an unknown role key', { roleKey: 'superuser', abacConditions: {} }],
    ['conditions it cannot interpret', { roleKey: 'project_manager', abacConditions: { A3: [] } }],
    ['conditions that are not an object', { roleKey: 'project_manager', abacConditions: null }],
  ])('ignores a role with %s, and says so', (_label, role) => {
    const result = principalFor(participation({ roles: [role] }));

    expect(result?.principal.assignments).toEqual([]);
    expect(result?.ignoredRoles).toEqual([role.roleKey]);
  });
});
