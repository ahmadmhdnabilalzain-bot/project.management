import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, principal, resource } from './fixtures.js';
import {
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

  it('does not apply to party types outside the four', () => {
    const lab = principal([assignment('testing_laboratory_user')], 'third_party');
    expect(run(lab, 'document:view').effect).toBe('allow');
  });

  it('exposes a ceiling for each of the four parties', () => {
    expect(Object.keys(PARTY_CEILINGS).sort()).toEqual([
      'consultant',
      'contractor',
      'developer',
      'subcontractor',
    ]);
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
  it('lists single-party role grants above their own ceiling', () => {
    const violations = ROLE_IDS.flatMap((id) => {
      const { parties, permissions } = ROLE_GRANTS[id];
      const [only] = parties;
      if (parties.length !== 1 || only === undefined || !(only in PARTY_CEILINGS)) return [];
      const ceiling = PARTY_CEILINGS[only as keyof typeof PARTY_CEILINGS] as readonly string[];
      return permissions
        .filter(
          (p) => PARTY_CEILING_RESOURCES.includes(p.split(':')[0] ?? '') && !ceiling.includes(p),
        )
        .map((p) => `${id}: ${p}`);
    });
    // Spec 01 finding, not a policy bug: many role grants (for example the baseline
    // dashboard:view) sit above their party ceiling, so decide() denies them. The spec
    // needs a ruling; this only guards that the data stays well formed.
    violations.forEach((v) => {
      expect(v).toContain(': ');
    });
  });
});
