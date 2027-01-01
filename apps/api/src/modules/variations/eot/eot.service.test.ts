import { describe, expect, it, vi } from 'vitest';
import type { CreateEotClaim } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../../contracts/index.js';
import { createStub } from '../../../../test/support/create-stub.js';
import * as repository from './eot.repository.js';
import { EotService, type EotServiceDependencies } from './eot.service.js';

vi.mock('./eot.repository.js');

const REFUSED = new Error('money in text');
const ORG = '11111111-1111-4111-8111-111111111111';
const tx = createStub<TenantTransaction>({});
const caller = { principal: { orgId: ORG } } as ContractCaller;
const WORDS = {
  titleEn: 'AED 5',
  titleAr: null,
  noticeClauseRef: undefined,
  entitlementClauseRef: null,
  climaticDataRef: null,
};

/** The claim is read by every party: the service refuses an amount even past the wire schema. */
function serviceRefusingText() {
  const checkAll = vi.fn(() => {
    throw REFUSED;
  });
  const deps = {
    decisions: { require: vi.fn(() => Promise.resolve()) },
    moneyGuard: { checkAll },
  } as unknown as EotServiceDependencies;
  return { service: new EotService(deps), checkAll };
}

describe('the money guard of a claim', () => {
  it('stops a new claim before anything is stored', async () => {
    const { service, checkAll } = serviceRefusingText();
    const input = { ...WORDS, variationLinks: [] } as unknown as CreateEotClaim;

    await expect(service.create(tx, caller, input)).rejects.toBe(REFUSED);
    expect(checkAll).toHaveBeenCalledWith(WORDS);
    expect(repository.insertClaim).not.toHaveBeenCalled();
  });

  it('stops an edit before anything is stored', async () => {
    const { service } = serviceRefusingText();
    vi.mocked(repository.findClaim).mockResolvedValue({
      raisedByOrgId: ORG,
      status: 'draft',
      rowVersion: 1,
    } as Awaited<ReturnType<typeof repository.findClaim>>);

    await expect(service.edit(tx, caller, 'c', { titleEn: 'AED 5' }, 1)).rejects.toBe(REFUSED);
    expect(repository.updateClaim).not.toHaveBeenCalled();
  });
});
