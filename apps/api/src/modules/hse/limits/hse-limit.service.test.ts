/**
 * The service's own refusals, asked directly: the route guard already turns most of these callers
 * away, and this holds if the guard is ever wired differently.
 */
import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import { HseLimitService } from './hse-limit.service.js';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const INPUT = { limits: [{ key: 'gas.flammable.max', value: 5, sourceNote: 'Method.' }] } as const;

type Assignment = Principal['assignments'][number];

function caller(
  partyTypeId: 'main_contractor' | 'developer',
  roleId: 'permit_authoriser' | 'consultant_hse_adviser',
  locationPrefixes: Assignment['locationPrefixes'] = 'all',
): Principal {
  return {
    tenantId: '00000000-0000-4000-8000-000000000002',
    userId: '00000000-0000-4000-8000-000000000003',
    orgId: '00000000-0000-4000-8000-000000000004',
    partyType: partyTypeId === 'main_contractor' ? 'contractor' : 'developer',
    partyTypeId,
    assignments: [{ roleId, scope: { level: 'project', projectId: PROJECT }, locationPrefixes }],
  };
}

function service() {
  const put = vi.fn().mockResolvedValue(undefined);
  const project = { key: 'gas.flammable.max', value: 10, sourceNote: 'Plan.', own: false };
  const deps: unknown = {
    repository: {
      list: vi.fn().mockResolvedValue([project]),
      lock: vi.fn().mockResolvedValue(undefined),
      hosts: vi.fn().mockResolvedValue(true),
      put,
    },
    moneyGuard: { checkAll: vi.fn() },
    audit: { record: vi.fn().mockResolvedValue(undefined) },
    clock: { now: () => new Date(0) },
  };
  const subject = new HseLimitService(deps as ConstructorParameters<typeof HseLimitService>[0]);
  return { subject, put };
}

const TX: never = null as never;

describe('who may set a company’s stricter limit', () => {
  it('a contractor’s authoriser for the whole project', async () => {
    const { subject, put } = service();
    await subject.putOwn(TX, caller('main_contractor', 'permit_authoriser'), PROJECT, {
      limits: [...INPUT.limits],
    });
    expect(put).toHaveBeenCalledOnce();
  });

  it.each([
    ['limited to one place', caller('main_contractor', 'permit_authoriser', ['/site/b1'])],
    ['of a company that is no contractor', caller('developer', 'permit_authoriser')],
  ])('nobody %s', async (_, principal) => {
    const { subject, put } = service();
    await expect(
      subject.putOwn(TX, principal, PROJECT, { limits: [...INPUT.limits] }),
    ).rejects.toMatchObject({ status: 403 });
    expect(put).not.toHaveBeenCalled();
  });
});
