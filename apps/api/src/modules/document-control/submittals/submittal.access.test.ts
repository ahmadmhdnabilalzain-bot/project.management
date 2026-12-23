import { decide, type Principal, type RoleId } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { submittalAccess } from './submittal.access.js';
import type { SubmittalAttributes } from './submittal.model.js';
import { submittalRouteResource } from './submittal.resource.js';

const PROJECT = '10000000-0000-4000-8000-000000000001';
const CONTRACTOR = '20000000-0000-4000-8000-000000000001';
const CONSULTANT = '20000000-0000-4000-8000-000000000002';

function principal(
  orgId: string,
  partyType: Principal['partyType'],
  roleId: RoleId,
  disciplines: 'all' | string[] = 'all',
): Principal {
  return {
    userId: '30000000-0000-4000-8000-000000000001',
    tenantId: '40000000-0000-4000-8000-000000000001',
    orgId,
    partyType,
    partyTypeId: partyType === 'consultant' ? 'lead_consultant' : 'main_contractor',
    assignments: [
      {
        roleId,
        scope: { level: 'project', projectId: PROJECT },
        disciplines,
        locationPrefixes: 'all',
      },
    ],
  };
}

const engineer = principal(CONTRACTOR, 'contractor', 'site_engineer', ['ARC']);
const reviewer = principal(CONSULTANT, 'consultant', 'resident_engineer');

const record = (change: Partial<SubmittalAttributes> = {}): SubmittalAttributes => ({
  id: '50000000-0000-4000-8000-000000000001',
  ownerOrgId: CONTRACTOR,
  disciplineCode: 'ARC',
  locationPath: null,
  ...change,
});

describe('submittalAccess', () => {
  it('lets an engineer write their own company’s record of their discipline only', () => {
    const access = submittalAccess(engineer, PROJECT);

    expect(access.mayCreate(record())).toBe(true);
    expect(access.mayEdit(record())).toBe(true);
    expect(access.mayCreate(record({ disciplineCode: 'MEP' }))).toBe(false);
    expect(access.mayView(record({ disciplineCode: 'MEP' }))).toBe(false);
  });

  it('lets the consultant read a shared record and never write it', () => {
    const access = submittalAccess(reviewer, PROJECT);

    expect(access.mayView(record())).toBe(true);
    expect(access.mayEdit(record())).toBe(false);
    expect(access.mayCreate(record())).toBe(false);
  });

  it('never lets a company write another company’s record, whatever its role', () => {
    const controller = principal(CONSULTANT, 'contractor', 'contractor_document_controller');

    expect(submittalAccess(controller, PROJECT).mayEdit(record())).toBe(false);
  });

  it('lets a consultant reviewer decide on the contractor’s record, with the review right only', () => {
    const access = submittalAccess(reviewer, PROJECT);

    expect(access.mayDecide(record(), 'submittal:review')).toBe(true);
    expect(access.mayDecide(record(), 'submittal:check')).toBe(false);
    expect(submittalAccess(engineer, PROJECT).mayDecide(record(), 'submittal:review')).toBe(false);
  });
});

describe('submittalRouteResource', () => {
  const effect = async (caller: Principal, permission: 'submittal:view' | 'submittal:create') => {
    const resource = await submittalRouteResource(permission)({
      principal: caller,
      params: { projectId: PROJECT },
    } as never);
    return resource === undefined
      ? 'none'
      : decide({ principal: caller, permission, resource }).effect;
  };

  it('opens the route to a caller limited to some disciplines', async () => {
    expect(await effect(engineer, 'submittal:view')).toBe('allow');
    expect(await effect(engineer, 'submittal:create')).toBe('allow');
  });

  it('keeps the create route closed to a reviewer', async () => {
    expect(await effect(reviewer, 'submittal:view')).toBe('allow');
    expect(await effect(reviewer, 'submittal:create')).toBe('deny');
  });
});
