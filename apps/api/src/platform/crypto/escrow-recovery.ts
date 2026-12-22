import type { TenantTransaction } from '../database/tenant-transaction.js';
import { CRYPTO_ERROR_REASONS, CryptoError, KEY_DOES_NOT_OPEN } from './crypto.errors.js';
import type { EscrowPrivateKey } from './escrow.js';
import { CANARY_HOLDER, type KeyCanary } from './key-canary.js';
import type { KeyHolders } from './key-holders.js';
import type { PersonKeyUpkeep, Recovered } from './person-key-upkeep.js';

const BATCH = 20;

type Recovering = Pick<PersonKeyUpkeep, 'subjects' | 'recover'>;

const add = (a: Recovered, b: Recovered): Recovered => ({
  recovered: a.recovered + b.recovered,
  alreadyOpen: a.alreadyOpen + b.alreadyOpen,
  lost: a.lost + b.lost,
  left: [...a.left, ...b.left],
});

const NOTHING: Recovered = { recovered: 0, alreadyOpen: 0, lost: 0, left: [] };

async function recoverHeld(
  tx: TenantTransaction,
  keys: Recovering,
  escrowKey: EscrowPrivateKey,
): Promise<Recovered> {
  let total = NOTHING;
  let after: string | null = null;
  for (;;) {
    const subjects: readonly string[] = await keys.subjects(tx, after, BATCH);
    for (const subject of subjects) {
      total = add(total, await keys.recover(tx, subject, escrowKey));
    }
    const last = subjects.at(-1);
    if (last === undefined) return total;
    after = last;
  }
}

/** False for a store that cannot open the canary, or a database without one. */
async function canaryOpens(
  tx: TenantTransaction,
  canary: Pick<KeyCanary, 'check'>,
): Promise<boolean> {
  try {
    await canary.check(tx);
    return true;
  } catch (error) {
    const closed =
      error instanceof CryptoError &&
      (error.reason === CRYPTO_ERROR_REASONS.canaryMissing || KEY_DOES_NOT_OPEN.has(error.reason));
    if (!closed) throw error;
    return false;
  }
}

/**
 * Puts one tenant's person keys under a new key store after the old one is lost (ADR-0019 D5.4).
 * It refuses a store that already opens the canary, unless told otherwise (a second run after a
 * partial recovery). The canary goes first and is checked in the transaction that recovers it, so
 * the wrong escrow key or a missing canary changes nothing. Each holder then commits on its own;
 * running it again is safe.
 */
export async function recoverFromEscrow(
  holders: KeyHolders,
  keys: Recovering,
  canary: Pick<KeyCanary, 'check'>,
  escrowKey: EscrowPrivateKey,
  { evenIfCanaryOpens = false }: { readonly evenIfCanaryOpens?: boolean } = {},
): Promise<Recovered> {
  let total = await holders.run(CANARY_HOLDER, async (tx) => {
    if (!evenIfCanaryOpens && (await canaryOpens(tx, canary))) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.recoveryNotNeeded,
        'This key store already opens the canary, so nothing is recovered. After a partial ' +
          'recovery, run again with --even-if-canary-opens.',
      );
    }
    const result = await recoverHeld(tx, keys, escrowKey);
    await canary.check(tx);
    return result;
  });
  for (const holder of await holders.list()) {
    if (holder === CANARY_HOLDER) continue;
    total = add(total, await holders.run(holder, (tx) => recoverHeld(tx, keys, escrowKey)));
  }
  return total;
}
