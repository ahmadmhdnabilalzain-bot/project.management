import { describe, expect, it } from 'vitest';
import { decideReference, REFERENCE_PERMISSIONS } from './decide-reference.js';
import { BASELINE_PERMISSIONS } from './generated/catalogue.js';
import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';
import { type Principal, ReasonCode, type RoleAssignment } from './model.js';

const onProject = (roleId: RoleId, extra: Partial<RoleAssignment> = {}): RoleAssignment => ({
  roleId,
  scope: { level: 'project', projectId: 'p1' },
  ...extra,
});
const person = (
  assignments: readonly RoleAssignment[],
  partyType: Principal['partyType'] = 'contractor',
): Principal => ({ userId: 'u', tenantId: 't', orgId: 'o', partyType, assignments });

const read = (
  principal: Principal,
  permission: keyof typeof REFERENCE_PERMISSIONS,
  activeMember = true,
) => decideReference({ principal, permission, activeMember }).reason;

describe('who reads the shared reference lists', () => {
  it('pins the lists that need no resource, and who reads each', () => {
    expect(REFERENCE_PERMISSIONS).toEqual({
      'document_type:view': 'member',
      'document_requirement:view': 'holder',
    });
  });

  it('opens to every member only what every role holds', () => {
    for (const [permission, who] of Object.entries(REFERENCE_PERMISSIONS)) {
      expect((BASELINE_PERMISSIONS as readonly string[]).includes(permission)).toBe(
        who === 'member',
      );
    }
  });

  it('lets an active member without a role read the document types only', () => {
    expect(read(person([]), 'document_type:view')).toBe(ReasonCode.Allowed);
    expect(read(person([]), 'document_requirement:view')).toBe(ReasonCode.NoGrant);
    expect(read(person([]), 'document_type:view', false)).toBe(ReasonCode.NoGrant);
  });

  it('asks for a role where a route reads more than every member may', () => {
    const asked = (roles: Parameters<typeof person>[0]) =>
      decideReference({
        principal: person(roles),
        permission: 'document_type:view',
        activeMember: true,
        throughRole: true,
      }).reason;

    expect(asked([])).toBe(ReasonCode.NoGrant);
    expect(asked([onProject('timekeeper_hr')])).toBe(ReasonCode.Allowed);
  });

  it.each(['project_manager', 'hse_manager', 'hr_officer'] as const)(
    'lets a %s of one project read the matrix',
    (roleId) => {
      expect(ROLE_GRANTS[roleId].permissions).toContain('document_requirement:view');
      expect(read(person([onProject(roleId)]), 'document_requirement:view')).toBe(
        ReasonCode.Allowed,
      );
      expect(read(person([onProject(roleId)]), 'document_requirement:view', false)).toBe(
        ReasonCode.NoGrant,
      );
    },
  );

  it('refuses a role that belongs to another party class', () => {
    const consultant = person([onProject('project_manager')], 'consultant');

    expect(read(consultant, 'document_requirement:view')).toBe(ReasonCode.NoGrant);
  });

  it('gives no client or consultant role the matrix', () => {
    const holders = Object.values(ROLE_GRANTS).filter(
      (role) =>
        (role.permissions as readonly string[]).includes('document_requirement:view') &&
        role.parties.some((party) => party === 'developer' || party === 'consultant'),
    );

    expect(holders).toEqual([]);
  });

  it('lets an explicit deny on any assignment win', () => {
    const denied = person([
      onProject('hr_officer'),
      onProject('hr_officer', { deny: ['document_type:view', 'document_requirement:view'] }),
    ]);

    expect(read(denied, 'document_type:view')).toBe(ReasonCode.ExplicitDeny);
    expect(read(denied, 'document_requirement:view')).toBe(ReasonCode.ExplicitDeny);
  });

  it('refuses a permission that is not a reference list', () => {
    expect(read(person([]), 'document_type:edit' as never)).toBe(ReasonCode.UnknownPermission);
  });
});

describe('the project seats of a reference read', () => {
  const nobody = person([], 'other');
  const manager = person([onProject('project_manager')]);
  const decide = (seats: readonly Principal[]) =>
    decideReference({
      principal: nobody,
      permission: 'document_requirement:view',
      activeMember: true,
      seats,
    }).reason;

  it('counts a role for the seat that holds it, with the party type of that seat', () => {
    expect(decide([person([], 'consultant'), manager])).toBe(ReasonCode.Allowed);
    expect(decide([person([onProject('project_manager')], 'consultant')])).toBe(ReasonCode.NoGrant);
  });

  it('lets an explicit deny on any seat win', () => {
    const denying = person([onProject('project_manager', { deny: ['document_requirement:view'] })]);

    expect(decide([manager, denying])).toBe(ReasonCode.ExplicitDeny);
  });
});
