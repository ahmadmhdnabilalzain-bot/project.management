import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, ORG, principal, resource } from './fixtures.js';
import type { Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, type RoleId } from './generated/role-grants.js';
import { type PartyType, ReasonCode } from './model.js';

const OTHER_ORG = 'org-other';

/** Every role that spec 01 limits to its own organisation, books or legal entity. */
const OWN_ORGANISATION_ROLES: readonly RoleId[] = [
  'contractor_estimator',
  'tender_manager',
  'bid_approver',
  'development_manager',
  'developer_finance',
  'tax_officer',
  'treasury_officer',
  'hr_supervisor',
];

const decideFor = (roleId: RoleId, permission: Permission, ownerOrgId: string) => {
  const party = ROLE_GRANTS[roleId].parties[0] as PartyType;
  return decide({
    principal: principal([assignment(roleId)], party),
    permission,
    resource: resource({ ownerOrgId, createdBy: 'user-1', makerUserIds: ['user-2'] }),
  });
};

describe('own-organisation limits', () => {
  it.each(OWN_ORGANISATION_ROLES)('%s never acts on another organisation record', (roleId) => {
    const allowedOnOwn = ROLE_GRANTS[roleId].permissions.filter(
      (permission) => decideFor(roleId, permission, ORG).effect === 'allow',
    );

    expect(allowedOnOwn.length).toBeGreaterThan(0);
    for (const permission of allowedOnOwn) {
      expect(decideFor(roleId, permission, OTHER_ORG).reason, permission).toBe(
        ReasonCode.OrgMismatch,
      );
    }
  });

  describe('security_supervisor (own organisation per permission)', () => {
    it.each(['attendance_device:manage', 'attendance_event:view'] as const)(
      '%s is own organisation only',
      (permission) => {
        expect(decideFor('security_supervisor', permission, ORG).effect).toBe('allow');
        expect(decideFor('security_supervisor', permission, OTHER_ORG).reason).toBe(
          ReasonCode.OrgMismatch,
        );
      },
    );

    it.each(['attendance_device:approve', 'attendance_device:view'] as const)(
      '%s reaches a device another organisation owns on the same project',
      (permission) => {
        expect(decideFor('security_supervisor', permission, OTHER_ORG).effect).toBe('allow');
      },
    );
  });
});
