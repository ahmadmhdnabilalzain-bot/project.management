import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, principal, resource } from './fixtures.js';
import {
  BASELINE_PERMISSIONS,
  PARTY_CEILING_RESOURCES,
  PARTY_CEILINGS,
  PERMISSION_SCOPES,
  PERMISSIONS,
  type Permission,
} from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';
import { type PartyType, type Principal, ReasonCode } from './model.js';
import { requiresParentWriteAction } from './parent-rule.js';

const run = (p: Principal, permission: Permission) =>
  decide({ principal: p, permission, resource: resource() });

describe('party ceilings (spec 01 3.4.1)', () => {
  it.each<[PartyType, Permission, boolean]>([
    ['consultant', 'submittal:approve', true],
    ['contractor', 'submittal:approve', false],
    ['subcontractor', 'submittal:approve', false],
    ['developer', 'submittal:approve', true],
    ['contractor', 'submittal:create', true],
    ['consultant', 'submittal:create', false],
  ])('%s holding every role that grants %s: ceiling allows = %s', (party, permission, allowed) => {
    // Give the principal every role that grants the permission, so only the ceiling can differ.
    const roles = ROLE_IDS.filter((id) => ROLE_GRANTS[id].permissions.includes(permission));
    const p = principal(
      roles.map((id) => assignment(id, { scope: { level: 'tenant' } })),
      party,
      { hostTenant: true },
    );
    const d = run(p, permission);
    expect(d.reason === ReasonCode.PartyCeiling).toBe(!allowed);
  });

  it('denies an action outside the ceiling even when the role grants it', () => {
    const p = principal([assignment('site_engineer')], 'contractor');
    expect(run(p, 'submittal:approve')).toMatchObject({ effect: 'deny' });
  });

  it('does not apply to resources without a 3.4.1 row', () => {
    expect(PARTY_CEILING_RESOURCES).not.toContain('project');
    expect(run(principal([assignment('project_manager')]), 'project:view').effect).toBe('allow');
  });

  it('refuses a party whose class has no ceiling, on a resource with a 3.4.1 row only', () => {
    const lab = principal([assignment('testing_laboratory_user')], 'third_party');
    expect(run(lab, 'document:view').reason).toBe(ReasonCode.PartyCeiling);
    expect(run(lab, 'labtest:view').effect).toBe('allow');
  });

  it('exposes a ceiling for each of the nine party classes (spec 01 3.4.1)', () => {
    expect(Object.keys(PARTY_CEILINGS).sort()).toEqual([
      'authority',
      'consultant',
      'contractor',
      'developer',
      'financier',
      'operator',
      'subcontractor',
      'supplier',
      'verifier',
    ]);
  });

  it('keeps ncr:view_cost out of the consultant ceiling (L-039, spec 01 3.4.1)', () => {
    expect(PARTY_CEILINGS.consultant).not.toContain('ncr:view_cost');
    expect(PARTY_CEILINGS.developer).toContain('ncr:view_cost');
    expect(PARTY_CEILINGS.contractor).toContain('ncr:view_cost');
  });

  it('gives the record-only classes only the baseline (spec 01 3.3.1)', () => {
    const baseline = [...PARTY_CEILINGS.authority].sort();
    expect([...PARTY_CEILINGS.financier].sort()).toEqual(baseline);
    expect([...PARTY_CEILINGS.operator].sort()).toEqual(baseline);
    for (const permission of baseline) {
      expect(PARTY_CEILINGS.consultant).toContain(permission);
    }
    expect(PARTY_CEILINGS.consultant.length).toBeGreaterThan(baseline.length);
  });
});

describe('scope marks (spec 01 3.3)', () => {
  const admin = (level: 'tenant' | 'project') =>
    principal(
      [assignment('tenant_admin', level === 'tenant' ? { scope: { level: 'tenant' } } : {})],
      'contractor',
      { hostTenant: true },
    );

  it('a (T) permission is granted only through a tenant-scope assignment', () => {
    expect(run(admin('project'), 'user:admin')).toMatchObject({
      effect: 'deny',
      reason: ReasonCode.TenantScopeRequired,
    });
    expect(run(admin('tenant'), 'user:admin').effect).toBe('allow');
  });

  it('a (T and project) permission is granted at either scope', () => {
    expect(PERMISSION_SCOPES['role:assign']).toBe('tenant_or_project');
    expect(run(admin('project'), 'role:assign').effect).toBe('allow');
    expect(run(admin('tenant'), 'role:assign').effect).toBe('allow');
  });

  it('a (G) permission always denies with a distinct reason until group scope exists', () => {
    const staff = principal(
      [assignment('platform_administrator', { scope: { level: 'tenant' } })],
      'other',
      { platformStaff: true },
    );
    expect(run(staff, 'rulepack:view').effect).toBe('allow');
    expect(run(staff, 'rulepack:admin')).toMatchObject({
      effect: 'deny',
      reason: ReasonCode.GroupScopeUnsupported,
    });
  });

  it('marks refer to catalogue permissions only', () => {
    Object.keys(PERMISSION_SCOPES).forEach((p) => {
      expect(PERMISSIONS as readonly string[]).toContain(p);
    });
  });
});

describe('parent write rule helper (spec 01 3.3.1)', () => {
  it.each<[Permission, boolean]>([
    ['attachment:add', true],
    ['signature:create', true],
    ['attachment:view', false],
    ['rfi:create', false],
  ])('%s -> %s', (permission, expected) => {
    expect(requiresParentWriteAction(permission)).toBe(expected);
  });
});

describe('role grants against party ceilings (data consistency)', () => {
  it('has no default-role grant above the ceiling of a party the role lists', () => {
    // The 3.3.1 baseline counts as inside every ceiling. Mirrors the generator's hard rule;
    // there is deliberately no allow-list of known violations.
    const baseline = new Set<string>(BASELINE_PERMISSIONS);
    const violations = ROLE_IDS.flatMap((id) => {
      const { parties, permissions } = ROLE_GRANTS[id];
      return parties
        .filter((party): party is keyof typeof PARTY_CEILINGS => party in PARTY_CEILINGS)
        .flatMap((party) => {
          const ceiling = PARTY_CEILINGS[party] as readonly string[];
          return permissions
            .filter(
              (p) =>
                PARTY_CEILING_RESOURCES.includes(p.split(':')[0] ?? '') &&
                !ceiling.includes(p) &&
                !baseline.has(p),
            )
            .map((p) => `${id} (${party}): ${p}`);
        });
    });
    expect(violations).toEqual([]);
  });

  it('keeps ceiling-governed permissions off roles whose party is any', () => {
    // The check above skips party `any`, because only `any` is unrestricted by a ceiling. That
    // makes a ceiling-governed grant on such a role invisible. This test pins every one of them.
    // An organisation admin is delegated to guests of every party class, so it must hold none.
    // The Legal officer (spec 05, R4) holds two document permissions and the contract register by design. A new entry
    // here needs a written reason, so adding a grant to an `any` role later fails the test.
    const baseline = new Set<string>(BASELINE_PERMISSIONS);
    const ceilingGoverned = Object.fromEntries(
      ROLE_IDS.filter((id) => (ROLE_GRANTS[id].parties as readonly string[]).includes('any')).map(
        (id) => [
          id,
          ROLE_GRANTS[id].permissions
            .filter(
              (p) => PARTY_CEILING_RESOURCES.includes(p.split(':')[0] ?? '') && !baseline.has(p),
            )
            .sort(),
        ],
      ),
    );
    expect(ceilingGoverned).toEqual({
      // contract:view is the register without amounts (CAT-CON-1); the value is contract:view_value.
      legal_officer: ['contract:view', 'document:download', 'document:view'],
      organisation_admin: [],
    });
  });
});
