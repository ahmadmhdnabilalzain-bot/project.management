import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import * as approval from '../approval/reads-approval.js';
import * as repository from './deviation.repository.js';
import { deviationSigningSource } from './deviation.signing.js';

vi.mock('./deviation.repository.js', () => ({ findDeviation: vi.fn(), findCost: vi.fn() }));
vi.mock('../approval/reads-approval.js', () => ({ readsApproval: vi.fn() }));

const tx = {} as unknown as TenantTransaction;
const row = (over: object = {}) =>
  ({ id: 'deviation', ref: 'DEV-1', hasCost: true, ...over }) as repository.StoredDeviation;

const cost = {
  currency: 'AED',
  costImpactMinor: -125_000n,
  contractorShareMinor: null,
  notes: '',
  signingSalt: 'one',
} as repository.StoredDeviationCost;

async function load(stored: repository.StoredDeviation, found?: repository.StoredDeviationCost) {
  vi.mocked(repository.findDeviation).mockResolvedValue(stored);
  vi.mocked(repository.findCost).mockResolvedValue(found);
  return deviationSigningSource().load(tx, { recordId: stored.id, forUpdate: false });
}

describe('what a signature on a deviation stands for', () => {
  it('signs the cost together with a value only the money side reads', async () => {
    const record = await load(row(), cost);
    expect(record?.fullyVisible).toBe(true);
    expect(record?.fields['cost']).toMatchObject({ salt: 'one', costImpactMinor: '-125000' });
  });

  it('is not fully visible to a signer who cannot read the cost', async () => {
    const record = await load(row());
    expect(record?.fullyVisible).toBe(false);
    expect(record?.fields['cost']).toBeNull();
  });

  it('needs no cost where the deviation has none', async () => {
    expect((await load(row({ hasCost: false })))?.fullyVisible).toBe(true);
  });

  it.each([true, false])('is shown to a company by who reads its approval: %s', async (reads) => {
    vi.mocked(repository.findDeviation).mockResolvedValue(row());
    vi.mocked(approval.readsApproval).mockResolvedValue(reads);
    const principal = { tenantId: 'tenant', orgId: 'company' };

    const shown = await deviationSigningSource().read(tx, {
      principal,
      projectId: 'project',
      recordId: 'deviation',
    } as never);

    expect(shown !== undefined).toBe(reads);
    expect(approval.readsApproval).toHaveBeenLastCalledWith(tx, row(), 'company');
  });

  it('signs nothing on a finding that has no reference yet', async () => {
    expect(await load(row({ ref: null }), cost)).toBeUndefined();
  });
});
