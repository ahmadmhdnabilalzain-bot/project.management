import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, ORG, principal, resource } from './fixtures.js';
import { type Permission, PERMISSIONS } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS, type RoleId } from './generated/role-grants.js';
import { type PartyType, ReasonCode } from './model.js';
import type { RoleDefinition } from './types.js';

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

// Named attendance records belong to the employer (other parties get headcounts only), and
// nobody writes, approves or decides on a record they cannot see.
describe('named attendance records stay inside the own organisation', () => {
  const DEPENDENT = [
    'attendance_event:approve',
    'attendance_review:view',
    'attendance_review:decide',
  ] as const;
  // Every action on a named record, so a new one is covered from the start. Headcounts are not named.
  const NAMED = PERMISSIONS.filter((permission) =>
    /^attendance_(?:event|day|review):/.test(permission),
  );

  const holdings = (permissions: readonly Permission[]) =>
    ROLE_IDS.flatMap((id) =>
      permissions
        .filter((permission) =>
          (ROLE_GRANTS[id].permissions as readonly string[]).includes(permission),
        )
        .map((permission) => [id, permission] as const),
    );

  it.each(holdings(NAMED))('%s: %s carries A2', (id, permission) => {
    const role: RoleDefinition = ROLE_GRANTS[id];
    const limited = role.abac.includes('A2') || (role.conditions[permission] ?? []).includes('A2');

    expect(limited).toBe(true);
  });

  it.each(holdings(DEPENDENT))('%s: %s is held with attendance_event:view', (id) => {
    expect(ROLE_GRANTS[id].permissions).toContain('attendance_event:view');
  });
});

// Records in the organisation-private (PRV) tables of the staff documents design, and the personal
// data spec 06 limits to the employer (R-8), never cross organisations.
describe('private personal records stay inside the own organisation', () => {
  const PRIVATE = PERMISSIONS.filter((permission) =>
    /^(?:person_record|person_document|person_certificate|company_document|expiry_item|expiry_watch|pro_case|worker_document):|^worker:(?:create|edit|export|offboard|view_identity|view_wage)$/.test(
      permission,
    ),
  );

  const cases = ROLE_IDS.flatMap((id) =>
    PRIVATE.filter((permission) =>
      (ROLE_GRANTS[id].permissions as readonly string[]).includes(permission),
    ).map((permission) => [id, permission] as const),
  );

  it.each(cases)('%s: %s carries A2', (id, permission) => {
    const role: RoleDefinition = ROLE_GRANTS[id];
    const limited = role.abac.includes('A2') || (role.conditions[permission] ?? []).includes('A2');

    expect(limited).toBe(true);
  });
});

// RULINGS §14: the client and consultant sides get workforce counts, never worker records.
describe('worker records stay with the employer and the main contractor', () => {
  const clientSide = ROLE_IDS.filter((id) =>
    (ROLE_GRANTS[id].parties as readonly string[]).some(
      (party) => party === 'consultant' || party === 'developer',
    ),
  );

  it('covers the consultant and client roles', () => {
    expect(clientSide).toEqual(expect.arrayContaining(['resident_engineer', 'inspector']));
  });

  it.each(clientSide)('%s does not hold worker:view', (id) => {
    expect(ROLE_GRANTS[id].permissions).not.toContain('worker:view');
  });
});

// L-061, money walls: no party sees another party's internal finances (wages, labour and internal
// cost). Money that passes between parties under a contract is scoped by the contract instead.
describe('internal finances stay inside the own organisation', () => {
  const INTERNAL_MONEY = PERMISSIONS.filter((permission) =>
    /^(?:payroll|wps|timesheet|plant_timesheet|budget|commitment|actual|forecast|cashflow_forecast|revenue|wip|margin|rate_buildup|feasibility_model|journal|bank_profile|payment|pdc|vendorinvoice|po|rfq|landed_cost|ct|vatreturn):|^(?:worker:view_wage|evm:view_cost|plant_hire:view_cost)$/.test(
      permission,
    ),
  );

  const cases = ROLE_IDS.flatMap((id) =>
    INTERNAL_MONEY.filter((permission) =>
      (ROLE_GRANTS[id].permissions as readonly string[]).includes(permission),
    ).map((permission) => [id, permission] as const),
  );

  it.each(cases)('%s: %s carries A2', (id, permission) => {
    const role: RoleDefinition = ROLE_GRANTS[id];
    const limited = role.abac.includes('A2') || (role.conditions[permission] ?? []).includes('A2');

    expect(limited).toBe(true);
  });
});

// RULINGS §14: the client and consultant sides see workforce counts, never named compliance rows.
describe('the client and consultant sides see compliance counts only', () => {
  const PROJECT_LEADS = [
    'project_director',
    'developer_representative',
    'lead_consultant_design_manager',
    'resident_engineer',
    'inspector',
  ] as const;

  const clientSide = ROLE_IDS.filter((id) =>
    (ROLE_GRANTS[id].parties as readonly string[]).some(
      (party) => party === 'consultant' || party === 'developer',
    ),
  );

  it.each(clientSide)('%s does not hold compliance_status:view', (id) => {
    expect(ROLE_GRANTS[id].permissions).not.toContain('compliance_status:view');
  });

  it.each(PROJECT_LEADS)('%s holds compliance_status:view_counts', (id) => {
    expect(ROLE_GRANTS[id].permissions).toContain('compliance_status:view_counts');
  });
});
