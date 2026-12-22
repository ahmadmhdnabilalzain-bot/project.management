import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { CRYPTO_ERROR_REASONS } from './crypto.errors.js';
import { combineEscrowShares, splitEscrowKey } from './escrow-shares.js';
import { EscrowSealer, generateEscrowKeys } from './escrow.js';

let sealer: EscrowSealer;
let shares: string[];
let otherShares: string[];
beforeAll(async () => {
  const keys = generateEscrowKeys();
  sealer = EscrowSealer.parse(keys.sealerFile);
  shares = await splitEscrowKey(keys.secret);
  otherShares = await splitEscrowKey(generateEscrowKeys().secret);
});

const refused = { reason: CRYPTO_ERROR_REASONS.escrowKeyInvalid };
const pick = (...indexes: number[]) => indexes.map((index) => shares[index] ?? '');

describe('escrow shares', () => {
  it.each([[[0, 1, 2]], [[4, 2, 0]], [[1, 3, 4]]])(
    'rebuilds the key from shares %j',
    async (ids) => {
      const dataKey = randomBytes(32);
      const key = await combineEscrowShares(pick(...ids));
      expect(key.unwrap(sealer.wrap(dataKey, 'context'), 'context')).toEqual(dataKey);
    },
  );

  it('refuses two shares', async () => {
    await expect(combineEscrowShares(pick(0, 1))).rejects.toMatchObject(refused);
  });

  it('does not count one share twice', async () => {
    await expect(combineEscrowShares(pick(0, 0, 1))).rejects.toMatchObject(refused);
  });

  it('refuses shares of two different ceremonies', async () => {
    const mixed = [...pick(0, 1), otherShares[2] ?? ''];
    await expect(combineEscrowShares(mixed)).rejects.toMatchObject(refused);
  });

  it('refuses a line that is not a share', async () => {
    await expect(combineEscrowShares([...pick(0, 1), 'hello'])).rejects.toMatchObject(refused);
  });
});
