import { describe, expect, it } from 'vitest';
import { assignment, ORG, principal, resource, run } from './fixtures.js';
import { type Principal, ReasonCode, type ResourceContext } from './model.js';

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
