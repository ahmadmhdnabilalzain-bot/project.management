import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, ORG, principal, resource } from './fixtures.js';
import {
  PARTY_CEILING_RESOURCES,
  PARTY_CEILINGS,
  PARTY_CLASS_IDS,
  type Permission,
  PERMISSIONS,
} from './generated/catalogue.js';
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
      // `any` and `host_tenant` roles can be held by a consultant or a client, so they count.
      (party) => ['consultant', 'developer', 'any', 'host_tenant'].includes(party),
    ),
  );

  it('covers the consultant and client roles', () => {
    expect(clientSide).toEqual(expect.arrayContaining(['resident_engineer', 'inspector']));
  });

  it.each(clientSide)('%s does not hold worker:view', (id) => {
    expect(ROLE_GRANTS[id].permissions).not.toContain('worker:view');
  });

  // Man-hour records can lead back to named people, so these roles read headcounts instead.
  it.each(clientSide)('%s does not hold man_hours:view', (id) => {
    expect(ROLE_GRANTS[id].permissions).not.toContain('man_hours:view');
  });
});

// L-061, money walls: no party sees another party's internal finances (wages, labour and internal
// cost). Money that passes between parties under a contract is scoped by the contract instead.
const OWN_BOOKS_RESOURCES: ReadonlySet<string> = new Set([
  'actual',
  'bank_profile',
  'bid_decision',
  'budget',
  'cashflow_forecast',
  'commitment',
  'ct',
  'dispute_matter',
  'erp',
  'feasibility_model',
  'forecast',
  'fx',
  'journal',
  'jv_venture',
  'landed_cost',
  'margin',
  'payment',
  'payroll',
  'pdc',
  'period',
  'plant_timesheet',
  'po',
  'rate_buildup',
  'rcm',
  'revenue',
  'rfq',
  'taxinvoice',
  'tender',
  'timesheet',
  'tp',
  'trn',
  'vat',
  'vatpolicy',
  'vatreturn',
  'vendorinvoice',
  'wip',
  'wps',
]);

// Internal money fields of resources that are not money as a whole.
const OWN_BOOKS_PERMISSIONS: ReadonlySet<string> = new Set([
  'evm:view_cost',
  'ipc:view_amount',
  'plant_hire:view_cost',
  'worker:view_wage',
]);

// Finance-module records that pass between parties, so another organisation must read them. Empty:
// under L-062 no value derived from a claim amount is readable by another party, tax invoices
// included. A new entry needs a ruling that names the ledger entry which allows it.
const CONTRACT_MONEY_RESOURCES: ReadonlySet<string> = new Set<string>();

// Module 05 records that the parties to a contract or a tender share. Each is scoped by contract or
// tender, and none may show another party a value derived from a claim amount (L-062).
const SHARED_COMMERCIAL_RESOURCES: ReadonlySet<string> = new Set([
  'back_charge',
  'bond',
  'boq',
  'contract',
  'contract_event',
  'contract_notice',
  'eot_claim',
  'insurance_policy',
  'ipc', // status only; `ipc:view_amount` is own books
  'subcontract',
  'subcontract_payment',
  'tender_addendum',
  'tender_award',
  'tender_bid',
  'tender_clarification',
  'tender_evaluation',
  'tender_invitation',
  'tender_package',
  'tender_price',
  'variation',
]);

// Module 05 resources that record no money.
const NOT_MONEY_RESOURCES: ReadonlySet<string> = new Set(['deviation', 'mobilisation', 'risk']);

const resourceOf = (permission: string): string => permission.slice(0, permission.indexOf(':'));

describe('internal finances stay inside the own organisation', () => {
  const INTERNAL_MONEY = PERMISSIONS.filter(
    (permission) =>
      OWN_BOOKS_RESOURCES.has(resourceOf(permission)) || OWN_BOOKS_PERMISSIONS.has(permission),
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

// L-062: the consultant has no books of their own that hold another party's tax invoices.
describe('consultant roles hold no tax invoice permission', () => {
  const consultants = ROLE_IDS.filter((id) =>
    (ROLE_GRANTS[id].parties as readonly string[]).includes('consultant'),
  );

  it.each(consultants)('%s holds no taxinvoice permission', (id) => {
    const held: readonly string[] = ROLE_GRANTS[id].permissions;

    expect(held.filter((permission) => permission.startsWith('taxinvoice:'))).toEqual([]);
  });
});

// A new commercial or finance permission must be classified before it can ship.
describe('every commercial and finance permission is classified', () => {
  const CATALOGUE = new URL('../../../docs/product/modules/01-platform-core.md', import.meta.url);
  const rows = readFileSync(CATALOGUE, 'utf8').split('\n');

  // Catalogue rows of one module: | `resource` | actions | <module> ... |
  const resourcesOf = (module: '05' | '07'): readonly string[] => {
    const row = new RegExp(`^\\| \`([a-z_]+)\` \\|[^|]*\\| ${module}\\b[^|]*\\|`);
    return rows.flatMap((line) => row.exec(line)?.[1] ?? []);
  };
  const permissionsOf = (resources: readonly string[]) =>
    PERMISSIONS.filter((permission) => resources.includes(resourceOf(permission)));
  const classesOf = (resource: string, classes: readonly ReadonlySet<string>[]) =>
    classes.filter((resources) => resources.has(resource)).length;

  it('reads both modules from the catalogue', () => {
    expect(resourcesOf('07')).toEqual(
      expect.arrayContaining(['budget', 'vat', 'period', 'taxinvoice', 'vatpolicy']),
    );
    expect(resourcesOf('05')).toEqual(
      expect.arrayContaining(['boq', 'ipc', 'dispute_matter', 'tender_price', 'cashflow_forecast']),
    );
  });

  it.each(permissionsOf(resourcesOf('07')))(
    'finance: %s is own books or contract money, never both',
    (permission) => {
      expect(
        classesOf(resourceOf(permission), [OWN_BOOKS_RESOURCES, CONTRACT_MONEY_RESOURCES]),
      ).toBe(1);
    },
  );

  it.each(permissionsOf(resourcesOf('05')))(
    'commercial: %s is own books, shared or not money, in one class only',
    (permission) => {
      expect(
        classesOf(resourceOf(permission), [
          OWN_BOOKS_RESOURCES,
          SHARED_COMMERCIAL_RESOURCES,
          NOT_MONEY_RESOURCES,
        ]),
      ).toBe(1);
    },
  );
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

// L-062 and spec 05 section 5.0: `ipc:*` opens the claim status, and only the raising contractor's
// money roles read the amount.
describe('payment claim amounts stay with the raising contractor', () => {
  const AMOUNT = 'ipc:view_amount';
  const holders = ROLE_IDS.filter((id) =>
    (ROLE_GRANTS[id].permissions as readonly string[]).includes(AMOUNT),
  );

  it('is held by the contractor money roles only', () => {
    expect(holders).toEqual(['quantity_surveyor', 'commercial_manager']);
  });

  it.each(
    ROLE_IDS.filter((id) =>
      (ROLE_GRANTS[id].parties as readonly string[]).includes('subcontractor'),
    ),
  )('%s holds no payment claim permission', (id) => {
    const held: readonly string[] = ROLE_GRANTS[id].permissions;

    expect(held.filter((permission) => permission.startsWith('ipc:'))).toEqual([]);
  });
});

// Labour on site reaches the client and consultant sides as counts, never as man-hour records.
describe('project leads read labour on site as counts', () => {
  it.each([
    'project_director',
    'developer_representative',
    'lead_consultant_design_manager',
    'resident_engineer',
    'inspector',
  ] as const)('%s holds attendance_headcount:view and not man_hours:view', (id) => {
    expect(ROLE_GRANTS[id].permissions).toContain('attendance_headcount:view');
    expect(ROLE_GRANTS[id].permissions).not.toContain('man_hours:view');
  });
});

// The ceiling bounds custom roles, so no custom role can widen who reads claims and invoices.
describe('party ceilings keep claim amounts and invoices narrow', () => {
  const ceilingsWith = (permission: string) =>
    PARTY_CLASS_IDS.filter((party) =>
      (PARTY_CEILINGS[party] as readonly string[]).includes(permission),
    );

  it('gives ipc:view_amount to the contractor class only', () => {
    expect(ceilingsWith('ipc:view_amount')).toEqual(['contractor']);
  });

  it.each(['ipc', 'taxinvoice'])('has a ceiling row for %s', (resource) => {
    expect(PARTY_CEILING_RESOURCES).toContain(resource);
  });

  it('keeps tax invoices out of the consultant ceiling', () => {
    expect(ceilingsWith('taxinvoice:view')).not.toContain('consultant');
  });

  it('lets the resident engineer read payment claim status', () => {
    expect(ROLE_GRANTS.resident_engineer.permissions).toContain('ipc:view');
  });
});

// Progress of the whole project is the main contractor's, to read and to record; another
// contractor on the project reads and records its own packages only.
describe.each(
  (['project_manager', 'planner'] as const).flatMap((roleId) =>
    (['progress:view', 'progress:edit'] as const).map((permission) => ({ roleId, permission })),
  ),
)('$roleId and $permission', ({ roleId, permission }) => {
  const view = (partyTypeId: string | undefined, ownerOrgId: string | undefined) => {
    return decide({
      principal: principal([assignment(roleId)], 'contractor', { partyTypeId }),
      permission,
      resource: resource({ ownerOrgId }),
    });
  };

  it('reaches every record for the main contractor', () => {
    expect(view('main_contractor', OTHER_ORG).effect).toBe('allow');
    expect(view('main_contractor', undefined).effect).toBe('allow');
  });

  it.each(['enabling_contractor', undefined])('stops at its own records for %s', (partyTypeId) => {
    expect(view(partyTypeId, ORG).effect).toBe('allow');
    expect(view(partyTypeId, OTHER_ORG).reason).toBe(ReasonCode.OrgMismatch);
    expect(view(partyTypeId, undefined).reason).toBe(ReasonCode.OrgMismatch);
  });
});
