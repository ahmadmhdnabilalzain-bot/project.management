import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, principal, resource } from './fixtures.js';
import type { Permission } from './generated/catalogue.js';
import { type Principal, ReasonCode, type ResourceContext } from './model.js';
import { validateAssignment } from './validate.js';

const run = (p: Principal, permission: Permission, r: ResourceContext = resource()) =>
  decide({ principal: p, permission, resource: r });

const fields = { title: 'S0', emiratesId: 'S3', wage: 'S4' } as const;

describe('review fix 1: S3/S4 clearance uses the full decision path', () => {
  it('masks S3 when the identity grant exists but its A3 condition fails for this resource', () => {
    const p = principal([
      assignment('hr_supervisor'),
      assignment('timekeeper_hr', { disciplines: ['MEP'] }),
    ]);
    const d = run(p, 'worker:view', resource({ discipline: 'ARCH', fields }));
    expect(d.effect).toBe('allow');
    expect(d.maskedFields).toContain('emiratesId');
    const ok = run(p, 'worker:view', resource({ discipline: 'MEP', fields }));
    expect(ok.maskedFields).not.toContain('emiratesId');
  });

  it('masks S4 when the wage grant exists but its A4 condition fails for this resource', () => {
    const p = principal([
      assignment('timekeeper_hr'),
      assignment('contractor_hr', { locationPrefixes: ['/site/b1'] }),
    ]);
    const elsewhere = run(p, 'worker:view', resource({ locationPath: '/site/b2', fields }));
    expect(elsewhere.maskedFields).toContain('wage');
    const inside = run(p, 'worker:view', resource({ locationPath: '/site/b1/l1', fields }));
    expect(inside.maskedFields).not.toContain('wage');
  });

  it('masks S3 granted through incident:view when that grant is out of scope', () => {
    const p = principal([
      assignment('hr_supervisor'),
      assignment('hse_manager', { scope: { level: 'project', projectId: 'other' } }),
    ]);
    expect(run(p, 'worker:view', resource({ fields })).maskedFields).toContain('emiratesId');
  });

  it('masks S4 when the clearance fails the party-role condition', () => {
    const p = principal([assignment('timekeeper_hr'), assignment('contractor_hr')], 'consultant');
    expect(run(p, 'worker:view', resource({ fields })).maskedFields).toContain('wage');
  });
});

describe('review fix 2: workflow assignee roles respect scope and ABAC', () => {
  const step = {
    assigneeUserIds: [],
    assigneeRoleIds: ['lead_consultant_design_manager' as const],
  };

  it('a role held on another project does not make the user an assignee here', () => {
    const p = principal(
      [
        assignment('resident_engineer'),
        assignment('lead_consultant_design_manager', {
          scope: { level: 'project', projectId: 'project-B' },
        }),
      ],
      'consultant',
    );
    const d = run(p, 'submittal:approve', resource({ workflow: { openStep: step } }));
    expect(d).toMatchObject({ effect: 'deny', reason: ReasonCode.WorkflowNotAssigned });
  });

  it('a role whose ABAC conditions fail for the record does not count', () => {
    const p = principal(
      [
        assignment('resident_engineer', { disciplines: ['ARCH'] }),
        assignment('lead_consultant_design_manager', { disciplines: ['MEP'] }),
      ],
      'consultant',
    );
    const d = run(
      p,
      'submittal:approve',
      resource({ discipline: 'ARCH', workflow: { openStep: step } }),
    );
    expect(d.reason).toBe(ReasonCode.WorkflowNotAssigned);
  });

  it('still counts a role held in scope with passing conditions', () => {
    const p = principal(
      [assignment('resident_engineer'), assignment('lead_consultant_design_manager')],
      'consultant',
    );
    expect(run(p, 'submittal:approve', resource({ workflow: { openStep: step } })).effect).toBe(
      'allow',
    );
  });
});

describe('review fix 3: only the party "any" is unrestricted', () => {
  it('a platform_staff role does not apply to a contractor user', () => {
    const p = principal([assignment('platform_administrator')]);
    expect(run(p, 'rulepack:view')).toMatchObject({
      effect: 'deny',
      reason: ReasonCode.PartyRoleMismatch,
    });
  });

  it('a platform_staff role applies when the principal is platform staff', () => {
    const p = principal([assignment('platform_administrator')], 'other', { platformStaff: true });
    expect(run(p, 'rulepack:view').effect).toBe('allow');
  });

  it('a host_tenant role does not apply to an ordinary contractor user', () => {
    const p = principal([assignment('tenant_admin')]);
    expect(run(p, 'user:view')).toMatchObject({ reason: ReasonCode.PartyRoleMismatch });
  });

  it('a host_tenant role applies when the principal belongs to the host tenant', () => {
    const p = principal([assignment('tenant_admin')], 'contractor', { hostTenant: true });
    expect(run(p, 'user:view').effect).toBe('allow');
  });

  it('a third_party role does not apply to a contractor user but applies to a third party', () => {
    const lab = assignment('testing_laboratory_user');
    expect(run(principal([lab]), 'labtest:view').reason).toBe(ReasonCode.PartyRoleMismatch);
    expect(run(principal([lab], 'third_party'), 'labtest:view').effect).toBe('allow');
  });

  it('a platform flag never widens a contractor role to another party', () => {
    const p = principal([assignment('site_engineer')], 'consultant', { platformStaff: true });
    expect(run(p, 'submittal:view').reason).toBe(ReasonCode.PartyRoleMismatch);
  });
});

describe('review fix 4: location prefixes are normalised and compared by segment', () => {
  const at = (prefix: string, path: string | undefined) =>
    run(
      principal([assignment('site_engineer', { locationPrefixes: [prefix] })]),
      'rfi:view',
      resource(path === undefined ? {} : { locationPath: path }),
    );

  it.each([
    ['', '/site/b1'],
    ['/', '/site/b1'],
    ['/', '/'],
    ['.', '/site'],
    ['..', '/site'],
    ['/site/..', '/site/b1'],
    ['/site//b1', '/site//b1'],
    ['/site/./b1', '/site/b1'],
    ['site/b1', 'site/b1'],
  ])('an invalid prefix %j never matches %j (fails closed)', (prefix, path) => {
    expect(at(prefix, path).effect).toBe('deny');
  });

  it.each([
    ['/site/b1', '/site/b1/../b2'],
    ['/site/b1', '/site/b1/./l3'],
    ['/site/b1', '/site/b1//l3'],
    ['/site/b1', '/site/b1/..'],
    ['/site/b1', ''],
    ['/site/b1', 'site/b1'],
  ])('an invalid resource path %j is never inside %j', (prefix, path) => {
    expect(at(prefix, path).effect).toBe('deny');
  });

  it('compares codes exactly: the spec defines no case folding for location codes', () => {
    expect(at('/site/b1', '/Site/B1/l3').effect).toBe('deny');
    expect(at('/Site/B1', '/Site/B1/l3').effect).toBe('allow');
  });

  it('allows one trailing slash on either value', () => {
    expect(at('/site/b1/', '/site/b1/l3/').effect).toBe('allow');
  });

  it('validateAssignment reports empty, root and dot-segment prefixes', () => {
    const bad = (prefix: string) =>
      validateAssignment(assignment('site_engineer', { locationPrefixes: [prefix] }));
    ['', '/', '.', '..', '/a/..', '/a//b', '/a/./b', 'a/b'].forEach((prefix) => {
      expect(bad(prefix).length, prefix).toBeGreaterThan(0);
    });
    expect(bad('/site/b1')).toEqual([]);
  });

  it('validateAssignment rejects an empty prefix list on a role that carries A4', () => {
    const issues = validateAssignment(assignment('site_engineer', { locationPrefixes: [] }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain('A4');
  });

  it('validateAssignment rejects an A3 role without disciplines, absent or empty', () => {
    const absent = assignment('site_engineer');
    const { disciplines: _dropped, ...withoutList } = absent;
    expect(validateAssignment(withoutList)[0]).toContain('A3');
    expect(validateAssignment({ ...absent, disciplines: [] })[0]).toContain('A3');
  });

  it('validateAssignment accepts a role without A3 or A4 and no lists', () => {
    expect(validateAssignment(assignment('project_manager'))).toEqual([]);
  });
});

describe('review fix 5: A5 is enforced from the role template', () => {
  it('denies editing another user record for a role that carries A5', () => {
    const p = principal([assignment('foreman')]);
    const d = run(p, 'dsr:edit', resource({ createdBy: 'someone-else' }));
    expect(d).toMatchObject({ effect: 'deny', reason: ReasonCode.NotOwner });
  });

  it('allows editing own record for a role that carries A5', () => {
    const p = principal([assignment('foreman')]);
    expect(run(p, 'dsr:edit', resource({ createdBy: 'user-1' })).effect).toBe('allow');
  });

  it('an assignment can explicitly override the template default', () => {
    const p = principal([assignment('foreman', { ownRecordsOnly: false })]);
    expect(run(p, 'dsr:edit', resource({ createdBy: 'someone-else' })).effect).toBe('allow');
  });

  it('does not restrict a role without A5 unless the assignment asks', () => {
    const open = principal([assignment('site_engineer')]);
    expect(run(open, 'rfi:edit', resource({ createdBy: 'someone-else' })).effect).toBe('allow');
    const own = principal([assignment('site_engineer', { ownRecordsOnly: true })]);
    expect(run(own, 'rfi:edit', resource({ createdBy: 'someone-else' })).reason).toBe(
      ReasonCode.NotOwner,
    );
  });

  it('never restricts reads', () => {
    const p = principal([assignment('foreman')]);
    expect(run(p, 'dsr:view', resource({ createdBy: 'someone-else' })).effect).toBe('allow');
  });
});

describe('review fix: A3 and A4 fail closed when the list is absent or empty', () => {
  const bare = (roleId: 'foreman' | 'resident_engineer', extra: object = {}) => ({
    roleId,
    scope: { level: 'project', projectId: 'project-1' } as const,
    ...extra,
  });

  it.each([
    ['absent', {}],
    ['empty', { locationPrefixes: [] }],
  ])('A4: a foreman with %s location prefixes is denied dsr:view anywhere', (_name, extra) => {
    const p = principal([bare('foreman', extra)]);
    const d = run(p, 'dsr:view', resource({ locationPath: '/site/zzz' }));
    expect(d).toMatchObject({ effect: 'deny', reason: ReasonCode.LocationOutOfScope });
  });

  it.each([
    ['absent', { locationPrefixes: ['/site'] }],
    ['empty', { locationPrefixes: ['/site'], disciplines: [] }],
  ])('A3: a resident engineer with %s disciplines is denied', (_name, extra) => {
    const p = principal([bare('resident_engineer', extra)], 'consultant');
    const d = run(p, 'submittal:view', resource({ discipline: 'ARCH', locationPath: '/site/a' }));
    expect(d).toMatchObject({ effect: 'deny', reason: ReasonCode.DisciplineMismatch });
  });

  it('a role without A3 or A4 keeps the list as an optional narrowing', () => {
    const open = principal([assignment('project_manager')]);
    expect(run(open, 'rfi:view', resource({ locationPath: '/anywhere' })).effect).toBe('allow');
    const narrowed = principal([assignment('project_manager', { locationPrefixes: ['/site/b2'] })]);
    expect(run(narrowed, 'rfi:view', resource({ locationPath: '/site/b1' })).effect).toBe('deny');
  });

  it('a listed location still allows', () => {
    const p = principal([bare('foreman', { locationPrefixes: ['/site/b1'] })]);
    expect(run(p, 'dsr:view', resource({ locationPath: '/site/b1/l2' })).effect).toBe('allow');
  });
});
