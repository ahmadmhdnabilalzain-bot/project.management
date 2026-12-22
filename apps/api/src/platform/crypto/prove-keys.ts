import { CANARY_HOLDER, type KeyCanary } from './key-canary.js';
import type { KeyHolders } from './key-holders.js';
import type { PersonDataKeys } from './person-data-keys.js';

/**
 * Proves that the key store in front of the database is the right one (ADR-0019 D5.2): the canary
 * opens, and so does one key under every wrapping key in use, since a store can hold the latest
 * master key version and have lost an earlier one. Returns how many wrapping keys were proven.
 */
export async function proveKeys(
  holders: KeyHolders,
  keys: Pick<PersonDataKeys, 'proveWrappingKeys'>,
  canary: Pick<KeyCanary, 'check'>,
): Promise<number> {
  await holders.run(CANARY_HOLDER, (tx) => canary.check(tx));
  return proveHeldKeys(holders, keys);
}

/** The proof over the keys that exist, which also stands when no canary is planted. */
export async function proveHeldKeys(
  holders: KeyHolders,
  keys: Pick<PersonDataKeys, 'proveWrappingKeys'>,
): Promise<number> {
  const proven = new Set<string>();
  for (const holder of await holders.list()) {
    await holders.run(holder, (tx) => keys.proveWrappingKeys(tx, proven));
  }
  return proven.size;
}
