import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * Port P-01: may work start or advance on this node? Called before a claim above zero is stored.
 * A blocked check throws `ProgressCommandError('holdPointBlocked', …)` with `params.holdPoint` and
 * `params.releasingParty`. Quality implements it from its hold point releases.
 */
export interface ProgressGate {
  check(
    tx: TenantTransaction,
    wbsNodeId: string,
    intent: { readonly claimedPpm: number },
  ): Promise<void>;
}

export const PROGRESS_GATE = Symbol('PROGRESS_GATE');

/** The null implementation used until quality's hold points exist: nothing is blocked. */
export const openProgressGate: ProgressGate = {
  check: () => Promise.resolve(),
};
