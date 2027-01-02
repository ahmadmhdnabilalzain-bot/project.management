/** Finance roles held in a company, for its own books (company-accounts design §8). */
import { describe, expect, it } from 'vitest';
import {
  COMPANY_APPOINTED_ROLE_IDS,
  COMPANY_FINANCE_ROLE_IDS,
  COMPANY_PAYROLL_ROLE_IDS,
  COMPANY_ROLE_IDS,
  companyRoleFitsParty,
  decideCompany,
  isCompanyOnlyRole,
  type CompanyFinanceRoleId,
  type CompanySeat,
} from './company-roles.js';
import { ORG, resource, TENANT } from './fixtures.js';
import type { Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';
import { isMoneyRole } from './money-roles.js';

const PARTIES = {
  contractor: { id: 'main_contractor', class: 'contractor' },
  developer: { id: 'developer', class: 'developer' },
  consultant: { id: 'lead_consultant', class: 'consultant' },
} as const;

const HOME: Readonly<Record<CompanyFinanceRoleId, keyof typeof PARTIES>> = {
  finance_manager: 'contractor',
  developer_finance: 'developer',
  consultant_finance: 'consultant',
  tax_officer: 'contractor',
};

const BOOKS: Readonly<Record<CompanyFinanceRoleId, readonly string[]>> = {
  finance_manager: ['view', 'review', 'approve', 'close', 'reopen', 'setup', 'export'],
  developer_finance: ['view', 'review', 'approve', 'close', 'setup', 'export'],
  consultant_finance: ['view', 'review', 'approve', 'close', 'reopen', 'setup', 'export'],
  tax_officer: ['view', 'export'],
};

const ACTS: Readonly<Record<string, Permission>> = {
  view: 'journal:view',
  review: 'journal:review',
  approve: 'journal:approve',
  close: 'period:close',
  reopen: 'period:reopen',
  setup: 'erp:configure',
  export: 'journal:export',
};

const seat = (role: CompanyFinanceRoleId, extra: Partial<CompanySeat> = {}): CompanySeat => ({
  userId: 'user-1',
  tenantId: TENANT,
  orgId: ORG,
  hostTenant: false,
  partyTypes: [PARTIES[HOME[role]]],
  roles: [role],
  ...extra,
});

/** An entry somebody else prepared: without a known preparer nothing is approved (R-54). */
const books = (ownerOrgId: string, makerUserIds: readonly string[] = ['user-2']) =>
  resource({ projectId: undefined, ownerOrgId, makerUserIds });

describe('finance roles held in a company', () => {
  it('are appointed, like the staff roles, and may also be a seat on a project', () => {
    expect(COMPANY_FINANCE_ROLE_IDS).toEqual([
      'finance_manager',
      'developer_finance',
      'consultant_finance',
      'tax_officer',
    ]);
    expect(COMPANY_APPOINTED_ROLE_IDS).toEqual([
      'hr_officer',
      'timekeeper_hr',
      ...COMPANY_FINANCE_ROLE_IDS,
      ...COMPANY_PAYROLL_ROLE_IDS,
    ]);
    expect(COMPANY_ROLE_IDS).toEqual(expect.arrayContaining([...COMPANY_FINANCE_ROLE_IDS]));
    expect(COMPANY_FINANCE_ROLE_IDS.filter(isCompanyOnlyRole)).toEqual([]);
    expect(COMPANY_FINANCE_ROLE_IDS.filter((role) => !isMoneyRole(role))).toEqual([]);
  });

  it.each(COMPANY_FINANCE_ROLE_IDS)('%s does exactly its part on the own books', (role) => {
    const allowed = Object.entries(ACTS)
      .filter(([, may]) => decideCompany(seat(role), may, books(ORG)).effect === 'allow')
      .map(([act]) => act);
    expect(allowed).toEqual(BOOKS[role]);
  });

  it.each(COMPANY_FINANCE_ROLE_IDS)('%s never approves an entry they prepared', (role) => {
    for (const record of [books(ORG, ['user-1']), books(ORG, ['user-2', 'user-1'])]) {
      expect(decideCompany(seat(role), 'journal:approve', record).effect).toBe('deny');
    }
    expect(
      decideCompany(
        seat(role),
        'journal:approve',
        resource({ ownerOrgId: ORG, projectId: undefined }),
      ).effect,
    ).toBe('deny');
  });

  it.each(COMPANY_FINANCE_ROLE_IDS)('%s reaches no books of another company', (role) => {
    for (const may of Object.values(ACTS)) {
      for (const hostTenant of [false, true]) {
        const decision = decideCompany(seat(role, { hostTenant }), may, books('other-org'));
        expect([decision.effect, decision.visibility], may).toEqual(['deny', 'hidden']);
      }
    }
  });

  it('fits a company of its own kind only', () => {
    expect(companyRoleFitsParty('consultant_finance', [PARTIES.consultant])).toBe(true);
    expect(companyRoleFitsParty('consultant_finance', [PARTIES.contractor])).toBe(false);
    expect(companyRoleFitsParty('finance_manager', [PARTIES.consultant])).toBe(false);
    expect(companyRoleFitsParty('developer_finance', [PARTIES.developer])).toBe(true);
    expect(companyRoleFitsParty('tax_officer', [PARTIES.developer])).toBe(true);
    expect(companyRoleFitsParty('tax_officer', [PARTIES.consultant])).toBe(false);
  });

  it('are the only roles that open the books: no project-only role does', () => {
    const openers = ROLE_IDS.filter((id) =>
      ROLE_GRANTS[id].permissions.some((may) => may.startsWith('journal:')),
    );
    expect([...openers].sort()).toEqual([...COMPANY_FINANCE_ROLE_IDS].sort());
  });
});
