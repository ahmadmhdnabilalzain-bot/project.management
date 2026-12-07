import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, ORG, principal, resource } from './fixtures.js';
import type { Permission } from './generated/catalogue.js';
import { type Principal, ReasonCode, type ResourceContext } from './model.js';

const run = (
  p: Principal,
  permission: Permission,
  r: ResourceContext = resource(),
  provisionalPartyScope = false,
) => decide({ principal: p, permission, resource: r, options: { provisionalPartyScope } });

describe('decide: guards before RBAC', () => {
  it('denies an unknown permission at run time', () => {
    const d = decide({
      principal: principal([assignment('site_engineer')]),
      permission: 'rfi:teleport' as Permission,
      resource: resource(),
    });
    expect(d).toMatchObject({ effect: 'deny', reason: ReasonCode.UnknownPermission });
  });

  it('hides records from another tenant', () => {
    const d = run(
      principal([assignment('site_engineer')]),
      'rfi:view',
      resource({ tenantId: 'other' }),
    );
    expect(d).toMatchObject({
      effect: 'deny',
      visibility: 'hidden',
      reason: ReasonCode.TenantMismatch,
    });
  });

  it('denies by default with no assignments, and hides the record', () => {
    const d = run(principal([]), 'rfi:view');
    expect(d).toMatchObject({ effect: 'deny', visibility: 'hidden', reason: ReasonCode.NoGrant });
  });

  it('treats an unknown role id as granting nothing', () => {
    const bad = principal([assignment('nope' as never)]);
    expect(run(bad, 'rfi:view')).toMatchObject({ effect: 'deny', reason: ReasonCode.NoGrant });
  });
});

describe('decide: RBAC and visibility mapping (D-04)', () => {
  const p = principal([assignment('read_only_auditor')], 'consultant', { hostTenant: true });

  it('allows a granted permission', () => {
    expect(run(p, 'rfi:view')).toMatchObject({
      effect: 'allow',
      visibility: 'visible',
      reason: ReasonCode.Allowed,
    });
  });

  it('denies an ungranted action on a visible record as visible (403)', () => {
    expect(run(p, 'rfi:create')).toMatchObject({
      effect: 'deny',
      visibility: 'visible',
      reason: ReasonCode.NoGrant,
    });
  });

  it('hides a record the principal cannot view, even for a write (404)', () => {
    const outsider = principal(
      [assignment('read_only_auditor', { scope: { level: 'project', projectId: 'p2' } })],
      'consultant',
      { hostTenant: true },
    );
    expect(run(outsider, 'rfi:create')).toMatchObject({ effect: 'deny', visibility: 'hidden' });
  });

  it('allows tenant-scope assignments on any project of the tenant', () => {
    const t = principal(
      [assignment('read_only_auditor', { scope: { level: 'tenant' } })],
      'consultant',
      { hostTenant: true },
    );
    expect(run(t, 'rfi:view', resource({ projectId: 'anything' })).effect).toBe('allow');
  });

  it('reports out of scope for a project-scoped assignment on another project', () => {
    const t = principal(
      [assignment('read_only_auditor', { scope: { level: 'project', projectId: 'p2' } })],
      'contractor',
      { hostTenant: true },
    );
    expect(run(t, 'rfi:view')).toMatchObject({
      reason: ReasonCode.OutOfScope,
      visibility: 'hidden',
    });
  });

  it('a project-scoped assignment never applies to a tenant-level record', () => {
    expect(run(p, 'rfi:view', resource({ projectId: undefined })).effect).toBe('deny');
  });
});

describe('decide: party role (ABAC)', () => {
  it('denies a contractor role held by a consultant organisation', () => {
    const p = principal([assignment('site_engineer')], 'consultant');
    expect(run(p, 'submittal:view')).toMatchObject({ reason: ReasonCode.PartyRoleMismatch });
  });

  it('accepts either listed party of a two-party role', () => {
    const p = principal([assignment('site_engineer')], 'subcontractor');
    expect(run(p, 'rfi:create').effect).toBe('allow');
  });

  it('does not restrict roles whose party is Any', () => {
    const p = principal([assignment('read_only_auditor')], 'other', { hostTenant: true });
    expect(run(p, 'rfi:view').effect).toBe('allow');
  });
});

describe('decide: organisation (A2) and the provisional party scope (D-05)', () => {
  const p = principal([assignment('site_engineer')]);

  it.each([
    ['owner org', { ownerOrgId: ORG }, true],
    ['assigned org', { ownerOrgId: 'x', assignedOrgId: ORG }, true],
    ['neither', { ownerOrgId: 'x', assignedOrgId: 'y' }, false],
    ['no org attributes (fail closed)', { ownerOrgId: undefined }, false],
  ])('A2: %s', (_name, extra, allowed) => {
    const d = run(p, 'rfi:view', resource(extra));
    expect(d.effect).toBe(allowed ? 'allow' : 'deny');
    if (!allowed) expect(d).toMatchObject({ reason: ReasonCode.OrgMismatch, visibility: 'hidden' });
  });

  it('ignores sharedWithOrgIds while the provisional flag is off', () => {
    const r = resource({ ownerOrgId: 'x', sharedWithOrgIds: [ORG] });
    expect(run(p, 'rfi:view', r, false).effect).toBe('deny');
  });

  it('honours sharedWithOrgIds when the provisional flag is on', () => {
    const r = resource({ ownerOrgId: 'x', sharedWithOrgIds: [ORG] });
    expect(run(p, 'rfi:view', r, true).effect).toBe('allow');
  });

  it('skips the org check for roles without A2', () => {
    const pm = principal([assignment('project_manager')]);
    expect(run(pm, 'project:view', resource({ ownerOrgId: 'x' })).effect).toBe('allow');
  });
});

describe('decide: discipline (A3) and location (A4)', () => {
  it.each([
    [['MEP'], 'MEP', true],
    [['MEP', 'CIVIL'], 'CIVIL', true],
    [['MEP'], 'ARCH', false],
    [['MEP'], undefined, false],
    [[], 'ARCH', false],
  ])('disciplines %j vs %s', (disciplines, value, allowed) => {
    const p = principal([assignment('site_engineer', { disciplines })]);
    const d = run(p, 'rfi:view', resource({ discipline: value }));
    expect(d.effect).toBe(allowed ? 'allow' : 'deny');
    if (!allowed) expect(d.reason).toBe(ReasonCode.DisciplineMismatch);
  });

  it.each([
    ['/site/b1/l3', '/site/b1/l3', true],
    ['/site/b1/l3', '/site/b1/l3/room-2', true],
    ['/site/b1/l3/', '/site/b1/l3/room-2', true],
    ['/site/b1/l3', '/site/b1/l30', false],
    ['/site/b1/l3', '/site/b1', false],
    ['/site/b1/l3', '/site/b2/l3', false],
    ['/site/b1/l3', undefined, false],
  ])('prefix %s vs %s', (prefix, path, allowed) => {
    const p = principal([assignment('site_engineer', { locationPrefixes: [prefix] })]);
    const d = run(p, 'rfi:view', resource({ locationPath: path }));
    expect(d.effect).toBe(allowed ? 'allow' : 'deny');
    if (!allowed) expect(d.reason).toBe(ReasonCode.LocationOutOfScope);
  });

  it('allows when any of several location prefixes matches', () => {
    const p = principal([assignment('site_engineer', { locationPrefixes: ['/a', '/b'] })]);
    expect(run(p, 'rfi:view', resource({ locationPath: '/b/x' })).effect).toBe('allow');
  });
});

describe('decide: confidential records (A8)', () => {
  it.each([
    [true, ['user-1'], true],
    [true, ['someone-else'], false],
    [true, undefined, false],
    [false, undefined, true],
  ])('confidential=%s accessList=%j', (confidential, accessList, allowed) => {
    const p = principal([assignment('site_engineer')]);
    const d = run(p, 'rfi:view', resource({ confidential, accessList }));
    expect(d.effect).toBe(allowed ? 'allow' : 'deny');
    if (!allowed) {
      expect(d).toMatchObject({ reason: ReasonCode.ConfidentialNotListed, visibility: 'hidden' });
    }
  });
});

describe('decide: record ownership (A5)', () => {
  const p = principal([assignment('site_engineer', { ownRecordsOnly: true })]);

  it('allows editing own records', () => {
    expect(run(p, 'rfi:edit', resource({ createdBy: 'user-1' })).effect).toBe('allow');
  });

  it('denies editing others records, visibly', () => {
    expect(run(p, 'rfi:edit', resource({ createdBy: 'u2' }))).toMatchObject({
      effect: 'deny',
      visibility: 'visible',
      reason: ReasonCode.NotOwner,
    });
  });

  it('still allows reading others records', () => {
    expect(run(p, 'rfi:view', resource({ createdBy: 'u2' })).effect).toBe('allow');
  });
});

describe('decide: workflow state and assignment (A6)', () => {
  const re = principal([assignment('resident_engineer')], 'consultant');
  const other = { assigneeUserIds: ['u9'], assigneeRoleIds: [] };

  it('denies a decision when the open step is assigned to someone else', () => {
    const d = run(re, 'submittal:approve', resource({ workflow: { openStep: other } }));
    expect(d).toMatchObject({
      effect: 'deny',
      visibility: 'visible',
      reason: ReasonCode.WorkflowNotAssigned,
    });
  });

  it('allows a decision when assigned by user id', () => {
    const step = { assigneeUserIds: ['user-1'], assigneeRoleIds: [] };
    expect(run(re, 'submittal:approve', resource({ workflow: { openStep: step } })).effect).toBe(
      'allow',
    );
  });

  it('allows a decision when assigned by role', () => {
    const step = { assigneeUserIds: [], assigneeRoleIds: ['resident_engineer' as const] };
    expect(run(re, 'submittal:approve', resource({ workflow: { openStep: step } })).effect).toBe(
      'allow',
    );
  });

  it('does not constrain decisions on records with no open step', () => {
    expect(run(re, 'submittal:approve', resource()).effect).toBe('allow');
  });

  it('does not constrain reads by the open step', () => {
    expect(run(re, 'submittal:view', resource({ workflow: { openStep: other } })).effect).toBe(
      'allow',
    );
  });

  it('denies edit and delete when the workflow locks the record', () => {
    const se = principal([assignment('site_engineer')]);
    expect(run(se, 'rfi:edit', resource({ workflow: { lockedForEdit: true } }))).toMatchObject({
      effect: 'deny',
      visibility: 'visible',
      reason: ReasonCode.WorkflowLocked,
    });
    expect(run(se, 'rfi:edit', resource({ workflow: { lockedForEdit: false } })).effect).toBe(
      'allow',
    );
  });
});

describe('decide: explicit deny', () => {
  it('beats an allow from the same assignment', () => {
    const p = principal([assignment('site_engineer', { deny: ['rfi:create'] })]);
    expect(run(p, 'rfi:create')).toMatchObject({ effect: 'deny', reason: ReasonCode.ExplicitDeny });
  });

  it('beats an allow from another assignment', () => {
    const p = principal([
      assignment('site_engineer'),
      assignment('project_manager', { deny: ['rfi:create'] }),
    ]);
    expect(run(p, 'rfi:create').reason).toBe(ReasonCode.ExplicitDeny);
  });

  it('only applies in the denying assignments scope', () => {
    const p = principal([
      assignment('site_engineer'),
      assignment('project_manager', {
        scope: { level: 'project', projectId: 'p2' },
        deny: ['rfi:create'],
      }),
    ]);
    expect(run(p, 'rfi:create').effect).toBe('allow');
  });

  it('denying view hides the record', () => {
    const p = principal([assignment('site_engineer', { deny: ['rfi:view'] })]);
    expect(run(p, 'rfi:view')).toMatchObject({ effect: 'deny', visibility: 'hidden' });
    expect(run(p, 'rfi:create')).toMatchObject({ effect: 'allow' });
  });

  it('a denied write on a record whose view is denied is hidden', () => {
    const p = principal([assignment('site_engineer', { deny: ['rfi:view', 'rfi:create'] })]);
    expect(run(p, 'rfi:create')).toMatchObject({
      reason: ReasonCode.ExplicitDeny,
      visibility: 'hidden',
    });
  });
});

describe('decide: field sensitivity (S1 to S4)', () => {
  const fields = { title: 'S0', note: 'S1', rate: 'S2', emiratesId: 'S3', wage: 'S4' } as const;
  const masked = (p: Principal, r: ResourceContext = resource({ fields })) =>
    run(p, 'worker:view', r).maskedFields;

  it('masks everything above S0 for a plain reader', () => {
    const p = principal([assignment('hr_supervisor')]);
    expect(masked(p)).toEqual(['emiratesId', 'rate', 'wage']);
  });

  it('S1 is visible only to the owning organisation', () => {
    const foreign = principal([assignment('hr_supervisor')], 'contractor', { orgId: 'o2' });
    const own = resource({ ownerOrgId: 'o2', assignedOrgId: 'o2', fields });
    const theirs = resource({ ownerOrgId: ORG, assignedOrgId: 'o2', fields });
    expect(run(foreign, 'worker:view', own).maskedFields).not.toContain('note');
    expect(run(foreign, 'worker:view', theirs).maskedFields).toContain('note');
  });

  it('S2 needs the commercial clearance', () => {
    const base = principal([assignment('hr_supervisor')]);
    expect(masked(base)).toContain('rate');
    expect(masked({ ...base, clearances: ['S2'] })).not.toContain('rate');
  });

  it('S3 needs worker:view_identity (or incident:view)', () => {
    expect(masked(principal([assignment('hr_supervisor')]))).toContain('emiratesId');
    expect(masked(principal([assignment('timekeeper_hr')]))).not.toContain('emiratesId');
  });

  it('S4 needs worker:view_wage', () => {
    expect(masked(principal([assignment('timekeeper_hr')]))).toContain('wage');
    expect(
      masked(principal([assignment('timekeeper_hr'), assignment('contractor_hr')])),
    ).not.toContain('wage');
  });

  it('an explicit deny of the S4 grant masks it again', () => {
    const p = principal([
      assignment('timekeeper_hr'),
      assignment('contractor_hr', { deny: ['worker:view_wage'] }),
    ]);
    expect(masked(p)).toContain('wage');
  });

  it('masks every field when the decision is deny', () => {
    expect(masked(principal([]))).toEqual(['emiratesId', 'note', 'rate', 'title', 'wage']);
  });

  it('masks a field of an unknown class', () => {
    const p = principal([assignment('timekeeper_hr')]);
    const r = resource({ fields: { odd: 'S9' as never } });
    expect(masked(p, r)).toEqual(['odd']);
  });

  it('returns no masked fields when the resource declares none', () => {
    expect(masked(principal([assignment('hr_supervisor')]), resource())).toEqual([]);
  });
});

describe('decide: several assignments', () => {
  it('allows when any one assignment satisfies every condition', () => {
    const p = principal([
      assignment('site_engineer', { disciplines: ['MEP'] }),
      assignment('site_engineer', { disciplines: ['ARCH'] }),
    ]);
    expect(run(p, 'rfi:view', resource({ discipline: 'ARCH' })).effect).toBe('allow');
  });

  it('does not mix conditions across assignments', () => {
    const p = principal([
      assignment('site_engineer', { disciplines: ['MEP'] }),
      assignment('site_engineer', { locationPrefixes: ['/x'] }),
    ]);
    expect(run(p, 'rfi:view', resource({ discipline: 'ARCH', locationPath: '/y' })).effect).toBe(
      'deny',
    );
  });

  it('reports the condition that got furthest', () => {
    const p = principal([
      assignment('site_engineer', { disciplines: ['MEP'] }),
      assignment('hr_supervisor'),
    ]);
    expect(run(p, 'rfi:view', resource({ discipline: 'X' })).reason).toBe(
      ReasonCode.DisciplineMismatch,
    );
  });
});
