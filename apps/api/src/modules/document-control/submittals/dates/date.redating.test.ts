import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import { submittalAccess } from '../submittal.access.js';
import { submittalRedating } from './date.redating.js';

const CONSULTANT = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
const CONTRACTOR = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';
const find = vi.fn();
const redating = submittalRedating({
  submittals: { find },
  dates: undefined as never,
  days: {} as never,
  outbox: { emit: vi.fn() },
});
const ask = (step: { key: string; organisationId: string }) =>
  redating.assertMayRedate(
    undefined as never,
    { type: 'submittal', id: 'a' },
    { ...step, projectId: 'p' },
    { orgId: CONSULTANT, assignments: [] } as unknown as Principal,
  );

// Each of the two is enough to refuse by itself, so each is shown by itself.
describe('the step whose date may move', () => {
  it.each([
    ['the caller’s company on another step', 'contractorReview', CONSULTANT],
    ['the consultant’s step of another company', 'consultantReview', CONTRACTOR],
  ])('is refused for %s, before the record is read', async (_case, key, organisationId) => {
    await expect(ask({ key, organisationId })).rejects.toMatchObject({ status: 403 });
    expect(find).not.toHaveBeenCalled();
  });
});

const adviser = {
  userId: 'u',
  tenantId: 't',
  orgId: CONSULTANT,
  partyType: 'consultant',
  partyTypeId: 'supervision_consultant',
  assignments: [
    {
      roleId: 'consultant_hse_adviser',
      scope: { type: 'project', projectId: 'p' },
      locationPrefixes: 'all',
      disciplines: 'all',
    },
  ],
} as unknown as Principal;

describe('the roles that may move a date', () => {
  it('leave out an adviser of the reviewing company who may review the record', async () => {
    find.mockResolvedValueOnce({
      id: 'a',
      ownerOrgId: CONTRACTOR,
      disciplineCode: null,
      locationPath: null,
    });
    // Without this the refusal below would prove nothing about the roles.
    expect(
      submittalAccess(adviser, 'p').mayDecide(
        { ownerOrgId: CONTRACTOR, disciplineCode: null, locationPath: null } as never,
        'submittal:review',
      ),
    ).toBe(true);

    await expect(
      redating.assertMayRedate(
        undefined as never,
        { type: 'submittal', id: 'a' },
        { key: 'consultantReview', organisationId: CONSULTANT, projectId: 'p' },
        adviser,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(find).toHaveBeenCalled();
  });
});
