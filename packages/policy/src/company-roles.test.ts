import { describe, expect, it } from 'vitest';
import {
  COMPANY_ROLE_IDS,
  companyRolesFor,
  decideCompany,
  heldCompanyPermissions,
  HOST_ONLY_COMPANY_ROLES,
  type CompanySeat,
} from './company-roles.js';
import { ORG, resource, TENANT } from './fixtures.js';
import type { Permission } from './generated/catalogue.js';
import { PARTY_TYPE_CLASSES } from './party-narrowing.js';

const contractor = { id: 'main_contractor', class: 'contractor' } as const;
const laboratory = { id: 'testing_lab', class: 'verifier' } as const;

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
  it('are a closed list, of which only organisation_admin is open to every company', () => {
    expect(COMPANY_ROLE_IDS).toEqual(['tenant_admin', 'read_only_auditor', 'organisation_admin']);
    expect(HOST_ONLY_COMPANY_ROLES).toEqual(['tenant_admin', 'read_only_auditor']);
  });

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
    const holder = seat({ hostTenant: true, roles: [role] });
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

  it.each(Object.entries(PARTY_TYPE_CLASSES))(
    'no company role of a %s company opens private money or staff data',
    (id, partyClass) => {
      const held = heldCompanyPermissions(
        seat({
          hostTenant: true,
          partyTypes: [{ id, class: partyClass }],
          roles: COMPANY_ROLE_IDS,
        }),
      );

      expect(NEVER.filter((permission) => held.includes(permission))).toEqual([]);
    },
  );
});
