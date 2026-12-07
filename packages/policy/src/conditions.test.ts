import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, ORG, principal, resource } from './fixtures.js';
import { SEPARATION_OF_DUTIES_PERMISSIONS, type Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS, type RoleId } from './generated/role-grants.js';
import { ReasonCode, type Principal, type ResourceContext } from './model.js';

const run = (p: Principal, permission: Permission, r: ResourceContext = resource()) =>
  decide({ principal: p, permission, resource: r });

const rolesHolding = (permission: Permission): readonly RoleId[] =>
  ROLE_IDS.filter((id) => ROLE_GRANTS[id].permissions.includes(permission));

describe('A9 own crew fails closed until crews exist (spec 01 3.2)', () => {
  const foremen = ['foreman', 'subcontractor_foreman'] as const;
  const a9Strings = [
    'worker:view',
    'attendance_event:create',
    'attendance_day:view',
    'timesheet:view',
  ] as const;

  it.each(foremen)('%s carries A9 on exactly the four named strings', (id) => {
    const withA9 = Object.entries(ROLE_GRANTS[id].conditions)
      .filter(([, conds]) => conds.includes('A9'))
      .map(([permission]) => permission)
      .sort();
    expect(withA9).toEqual([...a9Strings].sort());
  });

  it.each(a9Strings)('denies %s to a foreman and reports CREW_UNAVAILABLE', (permission) => {
    const p = principal([assignment('foreman')], 'contractor');
    const d = run(p, permission);
    expect(d.effect).toBe('deny');
    expect(d.reason).toBe(ReasonCode.CrewUnavailable);
  });

  it('does not touch a foreman string that has no A9', () => {
    const p = principal([assignment('foreman')], 'contractor');
    expect(run(p, 'dsr:view').effect).toBe('allow');
  });

  it('does not apply A9 to a role that lacks the condition', () => {
    const p = principal([assignment('hr_supervisor')], 'contractor');
    expect(run(p, 'worker:view').effect).toBe('allow');
  });
});

describe('per-string A5 and the presenter rule', () => {
  it('dsr:edit needs a record the foreman created (A5)', () => {
    const p = principal([assignment('foreman')], 'contractor');
    expect(run(p, 'dsr:edit', resource({ createdBy: 'someone-else' })).reason).toBe(
      ReasonCode.NotOwner,
    );
    expect(run(p, 'dsr:edit', resource({ createdBy: 'user-1' })).effect).toBe('allow');
  });

  it('dsr:create is not narrowed by the dsr:edit condition', () => {
    const p = principal([assignment('foreman')], 'contractor');
    expect(run(p, 'dsr:create', resource({ createdBy: 'someone-else' })).effect).toBe('allow');
  });

  it('tbt:record_attendance only on talks the foreman presents', () => {
    const p = principal([assignment('foreman')], 'contractor');
    expect(run(p, 'tbt:record_attendance', resource({ presenterId: 'user-2' })).reason).toBe(
      ReasonCode.NotPresenter,
    );
    expect(run(p, 'tbt:record_attendance', resource()).reason).toBe(ReasonCode.NotPresenter);
    expect(run(p, 'tbt:record_attendance', resource({ presenterId: 'user-1' })).effect).toBe(
      'allow',
    );
  });

  it('a presenter is not forced to be the talk creator (no A5 on tbt:record_attendance)', () => {
    const p = principal([assignment('foreman')], 'contractor');
    const r = resource({ presenterId: 'user-1', createdBy: 'user-9' });
    expect(run(p, 'tbt:record_attendance', r).effect).toBe('allow');
  });

  it('the HSE officer records attendance without the presenter rule', () => {
    const p = principal([assignment('hse_officer')], 'contractor');
    expect(run(p, 'tbt:record_attendance', resource({ presenterId: 'user-2' })).effect).toBe(
      'allow',
    );
  });
});

describe('separation of duties R-54', () => {
  it('lists exactly the eight maker-checker permissions', () => {
    expect([...SEPARATION_OF_DUTIES_PERMISSIONS].sort()).toEqual([
      'attendance_event:approve',
      'chat_message:export',
      'journal:approve',
      'ncr:close',
      'payment:approve',
      'taxinvoice:cancel',
      'trn:override',
      'wir:inspect',
    ]);
  });

  const holder = (permission: Permission): Principal => {
    const id = rolesHolding(permission)[0];
    if (id === undefined) throw new Error(`no role holds ${permission}`);
    const parties = ROLE_GRANTS[id].parties;
    const party = parties.find((x) => x !== 'any' && x !== 'host_tenant' && x !== 'platform_staff');
    return principal([assignment(id, { scope: { level: 'tenant' } })], party ?? 'contractor', {
      hostTenant: parties.includes('host_tenant'),
      platformStaff: parties.includes('platform_staff'),
    });
  };
  const base = (extra: Partial<ResourceContext>): ResourceContext =>
    resource({ ownerOrgId: ORG, assignedOrgId: ORG, ...extra });

  it.each(SEPARATION_OF_DUTIES_PERMISSIONS)('%s: a different user may act', (permission) => {
    const d = run(holder(permission), permission, base({ makerUserIds: ['maker-1'] }));
    expect(d).toMatchObject({ effect: 'allow', reason: ReasonCode.Allowed });
  });

  it.each(SEPARATION_OF_DUTIES_PERMISSIONS)('%s: the maker is denied (403)', (permission) => {
    const d = run(holder(permission), permission, base({ makerUserIds: ['maker-1', 'user-1'] }));
    expect(d).toMatchObject({
      effect: 'deny',
      reason: ReasonCode.SeparationOfDuties,
      visibility: 'visible',
    });
  });

  it.each(SEPARATION_OF_DUTIES_PERMISSIONS)('%s: unknown makers fail closed', (permission) => {
    const d = run(holder(permission), permission, base({}));
    expect(d).toMatchObject({ effect: 'deny', reason: ReasonCode.SeparationOfDuties });
  });

  it('does not constrain a permission outside the list', () => {
    const p = principal([assignment('site_engineer')], 'contractor');
    expect(run(p, 'rfi:view', resource({ makerUserIds: ['user-1'] })).effect).toBe('allow');
  });
});

describe('host-tenant-only permissions (spec 01 3.4.1 note)', () => {
  const hostOnly = ['audit_log:view', 'audit_log:export', 'document:legalhold'] as const;

  it.each(hostOnly)('%s is held only by roles whose party is Host tenant', (permission) => {
    const holders = rolesHolding(permission);
    expect(holders.length).toBeGreaterThan(0);
    expect(holders.every((id) => ROLE_GRANTS[id].parties.every((x) => x === 'host_tenant'))).toBe(
      true,
    );
  });

  it.each(hostOnly)('%s: a non-host principal with the role is denied', (permission) => {
    const id = rolesHolding(permission).at(0);
    if (id === undefined) throw new Error(`no role holds ${permission}`);
    const p = principal([assignment(id, { scope: { level: 'tenant' } })], 'contractor');
    expect(run(p, permission).reason).not.toBe(ReasonCode.Allowed);
  });

  it('the Tenant admin is not cut by a party ceiling when it is the host tenant', () => {
    const p = principal([assignment('tenant_admin', { scope: { level: 'tenant' } })], 'developer', {
      hostTenant: true,
    });
    expect(run(p, 'audit_log:view').effect).toBe('allow');
  });
});

describe('the host-tenant flag decides roles whose party is Host tenant', () => {
  const auditor = (hostTenant: boolean) =>
    principal([assignment('read_only_auditor')], 'contractor', { hostTenant });

  it('allows the host tenant', () => {
    expect(run(auditor(true), 'rfi:view').effect).toBe('allow');
  });

  it('refuses everyone else with PARTY_ROLE_MISMATCH', () => {
    expect(run(auditor(false), 'rfi:view').reason).toBe(ReasonCode.PartyRoleMismatch);
  });

  it('treats an absent flag like false', () => {
    const p = principal([assignment('read_only_auditor')], 'contractor');
    expect(run(p, 'rfi:view').reason).toBe(ReasonCode.PartyRoleMismatch);
  });
});
