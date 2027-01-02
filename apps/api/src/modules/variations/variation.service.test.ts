import { describe, expect, it, vi } from 'vitest';
import type { CreateVariation } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../contracts/index.js';
import { createStub } from '../../../test/support/create-stub.js';
import * as repository from './variation.repository.js';
import { VariationService, type VariationServiceDependencies } from './variation.service.js';

vi.mock('./variation.repository.js');

const REFUSED = new Error('money in text');
const ORG = '11111111-1111-4111-8111-111111111111';
const tx = createStub<TenantTransaction>({});
const caller = { principal: { orgId: ORG } } as ContractCaller;

/** The register is read by every party: the service refuses an amount even past the wire schema. */
function serviceRefusingText() {
  const checkAll = vi.fn(() => {
    throw REFUSED;
  });
  const deps = {
    decisions: { require: vi.fn(() => Promise.resolve()) },
    moneyGuard: { checkAll },
  } as unknown as VariationServiceDependencies;
  return { service: new VariationService(deps), checkAll };
}

describe('the money guard of the register', () => {
  it('stops a new variation before anything is stored', async () => {
    const { service, checkAll } = serviceRefusingText();
    const input = { titleEn: 'AED 5', titleAr: null, description: '' } as CreateVariation;
    vi.mocked(repository.insertVariation).mockRejectedValue(new Error('stored'));

    await expect(service.create(tx, caller, input)).rejects.toBe(REFUSED);
    expect(checkAll).toHaveBeenCalledWith({ titleEn: 'AED 5', titleAr: null, description: '' });
    expect(repository.insertVariation).not.toHaveBeenCalled();
  });

  it('stops an edit before anything is stored', async () => {
    const { service } = serviceRefusingText();
    vi.mocked(repository.findVariation).mockResolvedValue({
      raisedByOrgId: ORG,
      status: 'draft',
      rowVersion: 1,
    } as Awaited<ReturnType<typeof repository.findVariation>>);

    await expect(service.edit(tx, caller, 'v', { description: 'AED 5' }, 1)).rejects.toBe(REFUSED);
  });
});
