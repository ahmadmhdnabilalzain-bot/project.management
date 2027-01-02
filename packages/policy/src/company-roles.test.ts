import { describe, expect, it } from 'vitest';
import {
  COMPANY_APPOINTED_ROLE_IDS,
  COMPANY_ROLE_IDS,
  companyRoleFitsParty,
  companyRolesFor,
  COMPANY_ONLY_ROLE_IDS,
  COMPANY_STAFF_ROLE_IDS,
  decideCompany,
  heldCompanyPermissions,
  HOST_ONLY_COMPANY_ROLES,
  isCompanyOnlyRole,
  type CompanySeat,
} from './company-roles.js';
import { decide } from './decide.js';
import { ORG, resource, TENANT } from './fixtures.js';
import { PERMISSIONS, type Permission } from './generated/catalogue.js';
import { PARTY_TYPE_CLASSES } from './party-narrowing.js';

const contractor = { id: 'main_contractor', class: 'contractor' } as const;
const laboratory = { id: 'testing_lab', class: 'verifier' } as const;
const developer = { id: 'developer', class: 'developer' } as const;
const consultant = { id: 'lead_consultant', class: 'consultant' } as const;

const seat = (extra: Partial<CompanySeat> = {}): CompanySeat => ({
  userId: 'user-1',
  tenantId: TENANT,
  orgId: ORG,
  hostTenant: false,
  partyTypes: [contractor],
  roles: ['organisation_admin'],
  ...extra,
});

const own = resource({ projectId: undefined, ownerOrgId: ORG });

/** Claim amounts, wages, staff documents and subcontract money (RULINGS 15). */
const NEVER: readonly Permission[] = [
  'ipc:view_amount',
  'worker:view_wage',
  'man_hours:view',
  'person_document:view',
  'subcontract:view',
  'subcontract_payment:view',
  'rate_buildup:view',
];

describe('company roles (RULINGS 15)', () => {
  it('are a closed list: three of the company alone, and those a seat can also hold', () => {
    expect(COMPANY_ONLY_ROLE_IDS).toEqual([
      'tenant_admin',
      'read_only_auditor',
      'organisation_admin',
    ]);
    expect(COMPANY_STAFF_ROLE_IDS).toEqual(['hr_officer', 'timekeeper_hr']);
    expect(COMPANY_ROLE_IDS).toEqual([...COMPANY_ONLY_ROLE_IDS, ...COMPANY_APPOINTED_ROLE_IDS]);
    expect(HOST_ONLY_COMPANY_ROLES).toEqual(['tenant_admin', 'read_only_auditor']);
    expect(COMPANY_ROLE_IDS.filter(isCompanyOnlyRole)).toEqual(COMPANY_ONLY_ROLE_IDS);
  });

  // The host's `tenant_admin` alone keeps the register. Every role together, without it, reaches
  // no record of another company, in the host company as in a guest one.
  it.each([false, true])(
    'reaches another company through no role but tenant_admin (host company: %s)',
    (hostTenant) => {
      const roles = COMPANY_ROLE_IDS.filter((role) => role !== 'tenant_admin');
      const others = [
        resource({ projectId: undefined, ownerOrgId: 'org-other' }),
        resource({ projectId: undefined, ownerOrgId: undefined }),
      ];

      const reached = roles.flatMap((role) =>
        PERMISSIONS.filter((permission) =>
          others.some(
            (other) =>
              decideCompany(seat({ hostTenant, roles: [role] }), permission, other).effect ===
              'allow',
          ),
        ).map((permission) => `${role} ${permission}`),
      );

      expect(reached).toEqual([]);
    },
  );

  it('drops a host-only role from a company that is not the host', () => {
    expect(companyRolesFor(false, ['tenant_admin', 'organisation_admin', 'site_engineer'])).toEqual(
      ['organisation_admin'],
    );
    expect(companyRolesFor(true, ['tenant_admin', 'organisation_admin', 'site_engineer'])).toEqual([
      'tenant_admin',
      'organisation_admin',
    ]);
  });

  it('lets an organisation admin edit the own company', () => {
    expect(heldCompanyPermissions(seat())).toContain('organisation:edit');
    expect(decideCompany(seat(), 'organisation:edit', own).effect).toBe('allow');
  });

  // A project is decided by the seat alone, whatever else the resource says.
  it.each(COMPANY_ROLE_IDS)('gives %s nothing on a record of a project', (role) => {
    // A finance role holds something only in a company of its own kind.
    const partyTypes = [contractor, developer, consultant].filter((type) =>
      companyRoleFitsParty(role, [type]),
    );
    const holder = seat({
      hostTenant: true,
      roles: [role],
      partyTypes: [partyTypes[0] ?? contractor],
    });
    const ofProject = resource({ ownerOrgId: ORG });

    for (const permission of heldCompanyPermissions(holder)) {
      expect(decideCompany(holder, permission, ofProject)).toMatchObject({
        effect: 'deny',
        visibility: 'hidden',
      });
    }
    expect(heldCompanyPermissions(holder)).not.toEqual([]);
  });

  it('never reaches another company', () => {
    const other = resource({ projectId: undefined, ownerOrgId: 'org-other' });

    expect(decideCompany(seat(), 'organisation:edit', other).effect).toBe('deny');
  });

  /** The company register: the one thing a host administrator does on another company's record. */
  const REGISTER: readonly Permission[] = [
    'organisation:view',
    'organisation:create',
    'organisation:edit',
  ];

  /** And who may sign in to the installation, which the host answers for. */
  const ACCESS_ADMINISTRATION: readonly Permission[] = [
    'user:view',
    'user:invite',
    'user:suspend',
    'invitation:view',
    'invitation:revoke',
  ];

  it.each(HOST_ONLY_COMPANY_ROLES)('keeps %s of the host out of a guest company', (role) => {
    const host = seat({ hostTenant: true, roles: [role], partyTypes: [developer] });
    const guests = resource({ projectId: undefined, ownerOrgId: 'org-other' });
    const held = heldCompanyPermissions(host);

    const allowed = held.filter((one) => decideCompany(host, one, guests).effect === 'allow');

    expect(allowed).toEqual(
      role === 'tenant_admin'
        ? held.filter((p) => REGISTER.includes(p) || ACCESS_ADMINISTRATION.includes(p))
        : [],
    );
    expect(held.length).toBeGreaterThan(allowed.length);
  });

  it('lets the host administrator manage who may sign in for a guest company', () => {
    const host = seat({ hostTenant: true, roles: ['tenant_admin'], partyTypes: [developer] });
    const guests = resource({ projectId: undefined, ownerOrgId: 'org-other' });

    for (const permission of ACCESS_ADMINISTRATION) {
      expect(decideCompany(host, permission, guests).effect).toBe('allow');
    }
    // Nothing else of theirs: their profile, their records and their export stay theirs.
    for (const permission of ['user:edit', 'organisation:export', 'stamp:view'] as const) {
      expect(decideCompany(host, permission, guests).effect).toBe('deny');
    }
  });

  it('lets the host administrator keep the company register', () => {
    const host = seat({ hostTenant: true, roles: ['tenant_admin'], partyTypes: [developer] });
    const guests = resource({ projectId: undefined, ownerOrgId: 'org-other' });

    for (const permission of REGISTER) {
      expect(decideCompany(host, permission, guests).effect).toBe('allow');
    }
  });

  it('refuses a record that names no company, outside the register', () => {
    const unowned = resource({ projectId: undefined, ownerOrgId: undefined });

    expect(decideCompany(seat(), 'participant:view', unowned).effect).toBe('deny');
  });

  it('refuses when any party type of the company is refused', () => {
    const one = heldCompanyPermissions(seat({ partyTypes: [contractor] }));
    const two = new Set(heldCompanyPermissions(seat({ partyTypes: [laboratory] })));
    const onlyContractor = one.find((permission) => !two.has(permission));
    if (onlyContractor === undefined) throw new Error('the two types no longer differ');

    expect(decideCompany(seat(), onlyContractor, own).effect).toBe('allow');
    for (const partyTypes of [
      [contractor, laboratory],
      [laboratory, contractor],
    ]) {
      expect(decideCompany(seat({ partyTypes }), onlyContractor, own).effect).toBe('deny');
    }
  });

  it('refuses everything when no party type can sign in, or no role is held', () => {
    expect(heldCompanyPermissions(seat({ partyTypes: [] }))).toEqual([]);
    expect(heldCompanyPermissions(seat({ roles: [] }))).toEqual([]);
    expect(decideCompany(seat({ partyTypes: [] }), 'organisation:view', own).effect).toBe('deny');
  });

  it('allows only what every party type of the company may do', () => {
    const one = new Set(heldCompanyPermissions(seat({ partyTypes: [contractor] })));
    const two = new Set(heldCompanyPermissions(seat({ partyTypes: [laboratory] })));
    const both = heldCompanyPermissions(seat({ partyTypes: [contractor, laboratory] }));

    expect(both).toEqual([...one].filter((permission) => two.has(permission)));
    expect(both.length).toBeLessThan(one.size);
  });

  it('makes a host-only role count for the host company alone', () => {
    const roles = ['tenant_admin'] as const;

    expect(heldCompanyPermissions(seat({ roles, hostTenant: false }))).toEqual([]);
    expect(heldCompanyPermissions(seat({ roles, hostTenant: true }))).not.toEqual([]);
  });

  const heldBy = (id: string, roles: CompanySeat['roles']) =>
    heldCompanyPermissions(
      seat({
        hostTenant: true,
        partyTypes: [{ id, class: PARTY_TYPE_CLASSES[id] ?? 'other' }],
        roles,
      }),
    );

  it.each(Object.keys(PARTY_TYPE_CLASSES))(
    'no administrator or auditor of a %s company opens private money or staff data',
    (id) => {
      const held = heldBy(id, COMPANY_ONLY_ROLE_IDS);

      expect(NEVER.filter((permission) => held.includes(permission))).toEqual([]);
    },
  );

  it.each(Object.keys(PARTY_TYPE_CLASSES))(
    'the staff roles of a %s company open no money',
    (id) => {
      const held = heldBy(id, COMPANY_STAFF_ROLE_IDS);
      const money = NEVER.filter((permission) => permission !== 'person_document:view');

      expect(money.filter((permission) => held.includes(permission))).toEqual([]);
    },
  );
});

describe('the staff roles of a company (RULINGS 29)', () => {
  const PAPERS: readonly Permission[] = [
    'person_document:view',
    'person_document:create',
    'company_document:view',
    'company_document:edit',
    'worker:view_identity',
  ];
  const officer = (extra: Partial<CompanySeat> = {}) => seat({ roles: ['hr_officer'], ...extra });

  it.each(COMPANY_STAFF_ROLE_IDS)('open the papers of the own company to %s', (role) => {
    for (const permission of PAPERS) {
      expect(decideCompany(seat({ roles: [role] }), permission, own).effect, permission).toBe(
        'allow',
      );
    }
  });

  it('open nothing of another company, the host included', () => {
    const other = resource({ projectId: undefined, ownerOrgId: 'org-other' });

    for (const permission of PAPERS) {
      expect(decideCompany(officer({ hostTenant: true }), permission, other)).toMatchObject({
        effect: 'deny',
        visibility: 'hidden',
      });
    }
  });

  it('give an administrator none of them', () => {
    for (const permission of PAPERS) {
      expect(decideCompany(seat(), permission, own).effect, permission).toBe('deny');
    }
  });

  it.each(COMPANY_STAFF_ROLE_IDS)('never follow from a project seat of %s', (roleId) => {
    const onSeat = {
      userId: 'user-1',
      tenantId: TENANT,
      orgId: ORG,
      partyType: 'contractor' as const,
      partyTypeId: 'main_contractor',
      assignments: [
        { roleId, scope: { level: 'project' as const, projectId: resource().projectId ?? '' } },
      ],
    };

    for (const permission of PAPERS) {
      expect(decide({ principal: onSeat, permission, resource: own }).effect, permission).toBe(
        'deny',
      );
    }
  });

  it.each(COMPANY_STAFF_ROLE_IDS)('fit %s to a company only where it would work', (role) => {
    expect(companyRoleFitsParty(role, [contractor])).toBe(true);
    expect(companyRoleFitsParty(role, [developer])).toBe(false);
    expect(companyRoleFitsParty(role, [laboratory])).toBe(false);
    expect(companyRoleFitsParty(role, [contractor, developer])).toBe(false);
    expect(companyRoleFitsParty(role, [])).toBe(false);
  });

  it('only read while the company is suspended', () => {
    const suspended = officer({ suspended: true });

    expect(decideCompany(suspended, 'person_document:view', own).effect).toBe('allow');
    expect(decideCompany(suspended, 'person_document:create', own).effect).toBe('deny');
    expect(heldCompanyPermissions(suspended)).not.toContain('person_document:create');
  });
});
