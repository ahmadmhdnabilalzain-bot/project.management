import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import * as repository from './variation.repository.js';
import type { StoredPrice } from './variation-price.store.js';
import { variationSigningSource } from './variation.signing.js';

vi.mock('./variation.repository.js', () => ({ findVariation: vi.fn() }));

const tx = {} as unknown as TenantTransaction;
const QUOTED = 125_000n;
const row = (over: object = {}) =>
  ({
    id: 'variation',
    ref: 'VAR-1',
    hasCost: true,
    submittedAt: null,
    ...over,
  }) as unknown as repository.StoredVariation;

const price = (signingSalt: string) =>
  ({ currency: 'AED', quotedMinor: QUOTED, signingSalt }) as StoredPrice;

async function load(stored: repository.StoredVariation, found?: StoredPrice) {
  vi.mocked(repository.findVariation).mockResolvedValue(stored);
  const source = variationSigningSource({ find: () => Promise.resolve(found) });
  return source.load(tx, { recordId: stored.id, forUpdate: false });
}

describe('what a signature on a variation stands for', () => {
  it('signs the price together with a value only the money side reads', async () => {
    const record = await load(row(), price('one'));
    expect(record?.fullyVisible).toBe(true);
    expect(record?.fields['price']).toMatchObject({ salt: 'one', quotedMinor: '125000' });
  });

  it('is not fully visible to a signer who cannot read the price', async () => {
    const record = await load(row());
    expect(record?.fullyVisible).toBe(false);
    expect(record?.fields['price']).toBeNull();
  });

  it('needs no price where the variation has no cost', async () => {
    expect((await load(row({ hasCost: false })))?.fullyVisible).toBe(true);
  });

  it('signs nothing on a draft, which has no reference', async () => {
    expect(await load(row({ ref: null }), price('one'))).toBeUndefined();
  });
});
