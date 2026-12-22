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

/** False for a store that cannot open the canary. A database without one is an error. */
async function canaryOpens(
  tx: TenantTransaction,
  canary: Pick<KeyCanary, 'check'>,
): Promise<boolean> {
  try {
    await canary.check(tx);
    return true;
  } catch (error) {
    if (!(error instanceof CryptoError) || !KEY_DOES_NOT_OPEN.has(error.reason)) throw error;
    return false;
  }
}

export interface RecoveryTarget {
  /** The configured store's own id (its cluster id). */
  readonly storeId: string;
  /** The id the operator read from the store they mean to recover into. */
  readonly confirmedStoreId?: string | undefined;
  readonly evenIfCanaryOpens?: boolean;
}

/** Refuses before anything moves: keys leave the store that wraps them now. */
function refuseUnwanted(opens: boolean, target: RecoveryTarget): void {
  if (opens) {
    if (target.evenIfCanaryOpens === true) return;
    throw new CryptoError(
      CRYPTO_ERROR_REASONS.recoveryNotNeeded,
      'This key store already opens the canary, so nothing is recovered. After a partial ' +
        'recovery, run again with --even-if-canary-opens.',
    );
  }
  if (target.confirmedStoreId === target.storeId) return;
  throw new CryptoError(
    CRYPTO_ERROR_REASONS.recoveryNotConfirmed,
    'The keys of this database do not open under the configured store, and a recovery moves them ' +
      'into it. Read the Cluster ID of the store you mean (bao status) and run again with ' +
      '--into-store <that id>.',
  );
}

/**
 * Puts one tenant's person keys under a new key store after the old one is lost (ADR-0019 D5.4).
 * The operator names the store, and a store that already opens the canary is refused unless told
 * otherwise (a second run after a partial recovery). The canary goes first and is checked in the
 * transaction that recovers it, so the wrong escrow key or a missing canary changes nothing. Each
 * holder then commits on its own; running it again is safe.
 */
export async function recoverFromEscrow(
  holders: KeyHolders,
  keys: Recovering,
  canary: Pick<KeyCanary, 'check'>,
  escrowKey: EscrowPrivateKey,
  target: RecoveryTarget,
): Promise<Recovered> {
  let total = await holders.run(CANARY_HOLDER, async (tx) => {
    refuseUnwanted(await canaryOpens(tx, canary), target);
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
