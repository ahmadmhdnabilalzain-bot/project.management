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
        principalKeys: [
          `participant:${ids.participantId}`,
          `role:${ids.participantId}:project_manager`,
          `user:${ids.userId}`,
        ],
      },
      ignoredRoles: [],
    });
  });

  it.each([
    ['an invited participant', { participantStatus: 'invited' }],
    ['a removed participant', { participantStatus: 'removed' }],
    ['an inactive membership', { membershipStatus: 'inactive' }],
    ['no membership', { membershipStatus: null }],
    ['a subcontractor, which has no login', { partyType: 'subcontractor' }],
    ['a supplier, which has no login', { partyType: 'supplier' }],
    ['a party type this code does not know', { partyType: 'owner' }],
  ])('gives nothing for %s', (_label, overrides) => {
    expect(principalFor(participation(overrides))).toBeNull();
  });

  it('marks a suspended participant read only', () => {
    const result = principalFor(participation({ participantStatus: 'suspended' }));

    expect(result?.principal.suspended).toBe(true);
    expect(result?.scope.participantId).toBe(ids.participantId);
  });

  it('keys a role to the participation that holds it, sorted and once, and only if applied', () => {
    const role = (roleKey: string) => ({ roleKey, abacConditions: {} });
    const result = principalFor(
      participation({
        roles: [role('planner'), role('hse_manager'), role('planner'), role('nope')],
      }),
    );

    expect(result?.scope.principalKeys).toEqual([
      `participant:${ids.participantId}`,
      `role:${ids.participantId}:hse_manager`,
      `role:${ids.participantId}:planner`,
      `user:${ids.userId}`,
    ]);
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
