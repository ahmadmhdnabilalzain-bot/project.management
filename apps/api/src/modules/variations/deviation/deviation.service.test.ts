import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../../contracts/index.js';
import { createStub } from '../../../../test/support/create-stub.js';
import * as repository from './deviation.repository.js';
import { DeviationService, type DeviationServiceDependencies } from './deviation.service.js';

vi.mock('./deviation.repository.js');

const REFUSED = new Error('money in text');
const ORG = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const tx = createStub<TenantTransaction>({});
const caller = { principal: { orgId: ORG, partyType: 'consultant' } } as ContractCaller;

/** The register is read by every party: the service refuses an amount even past the wire schema. */
describe('the reason a deviation ends', () => {
  it.each(['withdraw', 'supersede'] as const)(
    'is guarded before a %s is stored',
    async (action) => {
      const checkAll = vi.fn(() => {
        throw REFUSED;
      });
      const service = new DeviationService({
        decisions: { require: vi.fn(() => Promise.resolve()) },
        moneyGuard: { checkAll },
      } as unknown as DeviationServiceDependencies);
      vi.mocked(repository.findDeviation).mockResolvedValue({
        id: ID,
        raisedByOrgId: ORG,
        status: 'raised',
        rowVersion: 1,
      } as repository.StoredDeviation);

      await expect(service[action](tx, caller, ID, { reason: 'AED 5' }, 1)).rejects.toBe(REFUSED);
      expect(checkAll).toHaveBeenCalledWith({ reason: 'AED 5' });
      expect(repository.updateDeviation).not.toHaveBeenCalled();
    },
  );
});
