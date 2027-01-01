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
  partyType: 'main_contractor',
  accessMode: 'user',
  participantStatus: 'active',
  membershipStatus: 'active',
  roles: [{ roleKey: 'project_manager', abacConditions: {} }],
  locationPaths: new Map(),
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
        partyTypeId: 'main_contractor',
        assignments: [
          { roleId: 'project_manager', scope: { level: 'project', projectId: ids.projectId } },
        ],
      },
      scope: {
        tenantId: ids.tenantId,
        projectId: ids.projectId,
        partyOrgId: ids.organisationId,
        participantId: ids.participantId,
        userId: ids.userId,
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
    ['a participation on record only', { accessMode: 'record_only' }],
    ['a party type this code does not know', { partyType: 'owner' }],
  ])('gives nothing for %s', (_label, overrides) => {
    expect(principalFor(participation(overrides))).toBeNull();
  });

  it.each([
    ['pmc', 'developer'],
    ['cost_consultant', 'developer'],
    ['supervision_consultant', 'consultant'],
  ])('carries the type %s of the row beside its class %s', (partyType, partyClass) => {
    expect(principalFor(participation({ partyType }))?.principal).toMatchObject({
      partyType: partyClass,
      partyTypeId: partyType,
    });
  });

  it('turns stored conditions into the lists the policy reads, resolving node ids to paths', () => {
    const [kept, archived] = [randomUUID(), randomUUID()];
    const result = principalFor(
      participation({
        locationPaths: new Map([[kept, '/SITE/B1']]),
        roles: [
          {
            roleKey: 'site_engineer',
            abacConditions: { disciplines: ['MEP'], locations: [kept, archived] },
          },
          { roleKey: 'qa_qc_engineer', abacConditions: { disciplines: 'all', locations: 'all' } },
        ],
      }),
    );

    expect(result?.principal.assignments).toMatchObject([
      { roleId: 'site_engineer', disciplines: ['MEP'], locationPrefixes: ['/SITE/B1'] },
      { roleId: 'qa_qc_engineer', disciplines: 'all', locationPrefixes: 'all' },
    ]);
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
    ['the key of a host role', { roleKey: 'tenant_admin', abacConditions: {} }],
    ['the key of the auditor role', { roleKey: 'read_only_auditor', abacConditions: {} }],
    ['the key of a company role', { roleKey: 'organisation_admin', abacConditions: {} }],
    ['conditions it cannot interpret', { roleKey: 'project_manager', abacConditions: { A3: [] } }],
    [
      'locations of which none is live, which would otherwise lift the restriction',
      { roleKey: 'project_manager', abacConditions: { locations: [randomUUID()] } },
    ],
    ['conditions that are not an object', { roleKey: 'project_manager', abacConditions: null }],
  ])('ignores a role with %s, and says so', (_label, role) => {
    const result = principalFor(participation({ roles: [role] }));

    expect(result?.principal.assignments).toEqual([]);
    expect(result?.ignoredRoles).toEqual([role.roleKey]);
  });
});
