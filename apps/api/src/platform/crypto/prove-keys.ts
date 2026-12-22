import { CryptoError } from './crypto.errors.js';
import { CANARY_HOLDER, type KeyCanary } from './key-canary.js';
import type { KeyHolders } from './key-holders.js';
import type { PersonKeyUpkeep, WrappingKeyProof } from './person-key-upkeep.js';

type Proving = Pick<PersonKeyUpkeep, 'proveWrappingKeys' | 'lostCount'>;

export interface KeysProven {
  readonly wrappingKeys: number;
  /** Keys marked lost, which the proof skips. */
  readonly lost: number;
}

/**
 * Proves that the key store in front of the database is the right one (ADR-0019 D5.2): the canary
 * opens, and so does a key under every wrapping key in use, since a store can hold the latest
 * master key version and have lost an earlier one.
 */
export async function proveKeys(
  holders: KeyHolders,
  keys: Proving,
  canary: Pick<KeyCanary, 'check'>,
): Promise<KeysProven> {
  await holders.run(CANARY_HOLDER, (tx) => canary.check(tx));
  return proveHeldKeys(holders, keys);
}

/** The proof over the keys that exist, which also stands when no canary is planted. */
export async function proveHeldKeys(holders: KeyHolders, keys: Proving): Promise<KeysProven> {
  const proof: WrappingKeyProof = { proven: new Set(), failed: new Map() };
  let lost = 0;
  for (const holder of await holders.list()) {
    lost += await holders.run(holder, async (tx) => {
      await keys.proveWrappingKeys(tx, proof);
      return keys.lostCount(tx);
    });
  }
  const [failed] = proof.failed;
  if (failed !== undefined) {
    const [id, reason] = failed;
    throw new CryptoError(reason, `The keys under ${id} do not open (${reason}).`);
  }
  return { wrappingKeys: proof.proven.size, lost };
}
