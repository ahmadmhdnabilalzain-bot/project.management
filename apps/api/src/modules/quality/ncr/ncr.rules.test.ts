import { describe, expect, it } from 'vitest';
import { checksAgain } from './ncr.rules.js';

const report = {
  projectId: 'p',
  respondingOrgId: 'contractor',
  locationPath: '/B1',
  rectifiedAt: new Date('2026-01-02T00:00:00Z'),
  disciplineCode: 'CIVIL',
  wbsNodeId: 'activity',
};

const request = {
  kind: 'work',
  projectId: 'p',
  ownerOrgId: 'contractor',
  counterpartOrgId: 'consultant',
  status: 'submitted',
  createdAt: new Date('2026-01-03T00:00:00Z'),
  disciplineCode: 'civil',
  wbsNodeId: 'activity',
  locationPath: '/B1/L2',
};

describe('the request that checks a defect again', () => {
  it('is a sent work inspection of the answering company, newer and at or inside the place', () => {
    expect(checksAgain(report, request)).toBe(true);
    expect(checksAgain({ ...report, wbsNodeId: null }, { ...request, wbsNodeId: 'any' })).toBe(
      true,
    );
  });

  it.each([
    ['a material inspection', { kind: 'material' }],
    ['another project', { projectId: 'other' }],
    ['another company', { ownerOrgId: 'rival' }],
    ['a draft', { status: 'draft' }],
    ['a cancelled request', { status: 'cancelled' }],
    ['a request nobody was sent', { counterpartOrgId: null }],
    ['a request older than the repair', { createdAt: new Date('2026-01-01T00:00:00Z') }],
    ['another trade', { disciplineCode: 'MECH' }],
    ['another activity', { wbsNodeId: 'other' }],
    ['a place beside it', { locationPath: '/B10' }],
  ])('is not %s', (_, change) => {
    expect(checksAgain(report, { ...request, ...change })).toBe(false);
  });

  it('is nothing before the defect is reported put right', () => {
    expect(checksAgain({ ...report, rectifiedAt: null }, request)).toBe(false);
  });
});
