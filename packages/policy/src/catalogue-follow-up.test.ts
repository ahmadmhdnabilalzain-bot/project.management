import { describe, expect, it } from 'vitest';
import { exceedsPartyCeiling } from './decision-rules.js';
import { principal } from './fixtures.js';
import { PARTY_CEILINGS, PERMISSIONS, type Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';
import { PARTY_TYPE_CLASSES, PARTY_TYPE_EXCLUSIONS } from './party-narrowing.js';
import type { RoleDefinition } from './types.js';

const holdersOf = (permission: string) =>
  ROLE_IDS.filter((id) => (ROLE_GRANTS[id].permissions as readonly string[]).includes(permission));

describe('removed from the catalogue (L-055, L-057, L-059, L-061)', () => {
  it.each([
    /^(person_document|person_certificate|company_document):verify$/,
    /^operator_(tenant|invitation):/,
    /^operator_access:(request|approve|review)$/,
    /^(sales_contract|buyer_instalment|buyer_handover):/,
    /escrow/,
    /^plant_timesheet:countersign$/, // L-061: suppliers have no login
  ])('has no permission matching %s', (pattern) => {
    expect(PERMISSIONS.filter((permission) => pattern.test(permission))).toEqual([]);
  });

  it('has no sales manager role', () => {
    expect(ROLE_IDS).not.toContain('sales_manager');
  });
});

// CAT-CON-1: the register has no amount; the value is a separate right.
describe('contract register and contract value', () => {
  const VALUE = 'contract:view_value' as Permission;

  it('keeps the value with the commercial roles of the employer and the contractor', () => {
    expect([...holdersOf(VALUE)].sort()).toEqual([
      'commercial_manager',
      'developer_finance',
      'project_director',
      'project_manager',
      'quantity_surveyor',
    ]);
  });

  it('is in no consultant ceiling', () => {
    expect(PARTY_CEILINGS.consultant).not.toContain(VALUE);
    expect(PARTY_CEILINGS.consultant).toContain('contract:view');
  });
});

// The main contractor also acts for record-only subcontractors, so the queue must not wait on two
// named people.
describe('who clears the attendance review queue', () => {
  it('adds the contractor project manager, limited to the own organisation', () => {
    expect([...holdersOf('attendance_review:decide')].sort()).toEqual([
      'project_manager',
      'security_supervisor',
      'timekeeper_hr',
    ]);
    expect(ROLE_GRANTS.project_manager.conditions['attendance_review:decide']).toContain('A2');
    expect(ROLE_GRANTS.project_manager.conditions['attendance_review:view']).toContain('A2');
  });

  it('is in no consultant or developer ceiling', () => {
    for (const party of ['consultant', 'developer'] as const) {
      expect(PARTY_CEILINGS[party]).not.toContain('attendance_review:decide');
    }
  });

  it.each(holdersOf('attendance_review:decide'))('%s is a contractor role only', (id) => {
    expect(ROLE_GRANTS[id].parties).toEqual(['contractor']);
  });
});

describe('a host-tenant role that is not built in keeps the party ceiling', () => {
  const custom = (id: string): RoleDefinition => ({
    id,
    name: 'Custom',
    parties: ['host_tenant'],
    abac: [],
    permissions: ['submittal:approve', 'submittal:create'],
    conditions: {},
  });
  const host = principal([], 'consultant', { hostTenant: true });

  it.each(['custom_approver', 'tenant_admin'])('bounds a custom role with id %s', (id) => {
    expect(exceedsPartyCeiling(host, custom(id), 'submittal:approve')).toBe(false);
    expect(exceedsPartyCeiling(host, custom(id), 'submittal:create')).toBe(true);
  });

  it('leaves the built-in host roles as they are', () => {
    expect(exceedsPartyCeiling(host, ROLE_GRANTS.tenant_admin, 'project:view')).toBe(false);
    expect(
      ROLE_GRANTS.tenant_admin.permissions.filter((permission) =>
        exceedsPartyCeiling(host, ROLE_GRANTS.tenant_admin, permission),
      ),
    ).toEqual([]);
  });
});

// Ruling on CAT-CON-1: amounts go to the developer and main contractor classes only, never to a
// consultant. The ceiling enforces it, because a role name says nothing about who holds it.
describe('the contract value never reaches a consultant', () => {
  const VALUE = 'contract:view_value' as Permission;
  const custom: RoleDefinition = {
    id: 'custom_commercial',
    name: 'Custom',
    parties: ['any', 'host_tenant'],
    abac: [],
    permissions: [VALUE],
    conditions: {},
  };
  const roles = (): RoleDefinition[] => [
    ROLE_GRANTS.project_manager,
    ROLE_GRANTS.quantity_surveyor,
    custom,
  ];
  const denied = (p: ReturnType<typeof principal>) =>
    roles().map((role) => exceedsPartyCeiling(p, role, VALUE));

  it.each([false, true])('denies the consultant class (host: %s)', (hostTenant) => {
    expect(denied(principal([], 'consultant', { hostTenant }))).toEqual([true, true, true]);
  });

  // PMC and cost consultant are consultants that sit in the developer class (spec 01 3.7).
  it.each(['pmc', 'cost_consultant'])('denies the %s party type, host or not', (partyTypeId) => {
    for (const hostTenant of [false, true]) {
      expect(denied(principal([], 'developer', { partyTypeId, hostTenant }))).toEqual([
        true,
        true,
        true,
      ]);
    }
  });

  it.each(['developer', 'contractor'] as const)('allows the %s class', (party) => {
    expect(denied(principal([], party))).toEqual([false, false, false]);
  });

  it.each(['subcontractor', 'supplier'] as const)('denies the %s class', (party) => {
    expect(denied(principal([], party))).toEqual([true, true, true]);
  });

  // The exclusion must not depend on the narrowing table, which is still empty.
  it('names the excluded party types apart from the narrowing table', () => {
    expect(PARTY_TYPE_EXCLUSIONS).toEqual({
      pmc: [VALUE, 'contract:create', 'contract:edit', 'boq:view_price', 'boq:approve'],
      cost_consultant: [VALUE, 'boq:view_price', 'boq:approve'],
    });
  });
});

// Tender design 2.1. A custom role shows that the ceiling refuses, whatever a role grants.
describe('who may administer a project stage', () => {
  const custom: RoleDefinition = {
    id: 'custom_stage',
    name: 'Custom',
    parties: ['any'],
    abac: [],
    permissions: ['project_stage:view', 'project_stage:admin', 'project_stage:reopen'],
    conditions: {},
  };
  const allowed = (partyTypeId: string) =>
    custom.permissions.filter(
      (permission) =>
        !exceedsPartyCeiling(
          principal([], PARTY_TYPE_CLASSES[partyTypeId], { partyTypeId }),
          custom,
          permission,
        ),
    );

  it.each(['developer', 'pmc'])('the client side does: %s', (type) => {
    expect(allowed(type)).toEqual(custom.permissions);
  });

  it('a lead consultant opens a stage and never reopens one', () => {
    expect(allowed('lead_consultant')).toEqual(['project_stage:view', 'project_stage:admin']);
  });

  it.each([
    'cost_consultant',
    'mep_consultant',
    'design_subconsultant',
    'supervision_consultant',
    'main_contractor',
    'enabling_contractor',
    'testing_lab',
  ])('a %s only sees it', (type) => {
    expect(allowed(type)).toEqual(['project_stage:view']);
  });

  // The stage service relies on this: it asks nothing more about a company of the client's class.
  it.each([false, true])('no built-in role lets a cost consultant move one (host: %s)', (host) => {
    const moves: Permission[] = ['project_stage:admin', 'project_stage:reopen'];
    const caller = principal([], 'developer', {
      partyTypeId: 'cost_consultant',
      hostTenant: host,
    });
    const through = moves.flatMap((permission) =>
      holdersOf(permission).filter(
        (id) => !exceedsPartyCeiling(caller, ROLE_GRANTS[id], permission),
      ),
    );

    expect(moves.flatMap(holdersOf)).not.toEqual([]);
    expect(through).toEqual([]);
  });
});
