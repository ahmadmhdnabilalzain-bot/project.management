import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { EscrowPrivateKey } from './escrow.js';
import { CANARY_HOLDER, type KeyCanary } from './key-canary.js';
import type { KeyHolders } from './key-holders.js';
import type { PersonDataKeys } from './person-data-keys.js';

const BATCH = 20;

export interface Recovery {
  readonly recovered: number;
  /** Key ids, never people, whose escrow copy is missing or does not open. */
  readonly left: readonly string[];
}

type Recovering = Pick<PersonDataKeys, 'subjects' | 'recover'>;

async function recoverHeld(
  tx: TenantTransaction,
  keys: Recovering,
  escrowKey: EscrowPrivateKey,
): Promise<Recovery> {
  let recovered = 0;
  const left: string[] = [];
  let after: string | null = null;
  for (;;) {
    const subjects: readonly string[] = await keys.subjects(tx, after, BATCH);
    for (const subject of subjects) {
      const result = await keys.recover(tx, subject, escrowKey);
      recovered += result.recovered;
      left.push(...result.left);
    }
    const last = subjects.at(-1);
    if (last === undefined) return { recovered, left };
    after = last;
  }
}

/**
 * Puts one tenant's person keys under a new key store after the old one is lost (ADR-0019 D5.4).
 * The canary goes first and is checked in the transaction that recovers it, so the wrong escrow
 * key or a missing canary changes nothing. Each holder then commits on its own; running it again
 * is safe.
 */
export async function recoverFromEscrow(
  holders: KeyHolders,
  keys: Recovering,
  canary: Pick<KeyCanary, 'check'>,
  escrowKey: EscrowPrivateKey,
): Promise<Recovery> {
  const first = await holders.run(CANARY_HOLDER, async (tx) => {
    const result = await recoverHeld(tx, keys, escrowKey);
    await canary.check(tx);
    return result;
  });
  let { recovered } = first;
  const left = [...first.left];
  for (const holder of await holders.list()) {
    if (holder === CANARY_HOLDER) continue;
    const result = await holders.run(holder, (tx) => recoverHeld(tx, keys, escrowKey));
    recovered += result.recovered;
    left.push(...result.left);
  }
  return { recovered, left };
}
