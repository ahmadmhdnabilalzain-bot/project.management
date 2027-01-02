import { certifiedChanges, claimedChanges, type WeekValue } from '@pm/progress';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  type LeafChanges,
  type LeafKey,
  type LeafLedger,
  SeriesRepository,
  type StoredLeafSeries,
} from './series.repository.js';

export interface LeafRebuild {
  /** `built`: there was no row. `changed`: the row differed from the ledger and was rewritten. */
  readonly outcome: 'unchanged' | 'built' | 'changed';
  readonly previous: StoredLeafSeries | null;
  readonly newestAt: Date | null;
}

const same = (left: readonly WeekValue[], right: readonly WeekValue[]): boolean =>
  left.length === right.length &&
  left.every((a, i) => a.weekEnding === right[i]?.weekEnding && a.ppm === right[i].ppm);

/** What the series of a leaf is, from its ledger. */
export const changesOf = (ledger: LeafLedger): LeafChanges => ({
  claimed: claimedChanges(ledger.claims),
  certified: certifiedChanges(ledger.decisions),
});

/**
 * Rewrites the series of one leaf from its ledger. It reads the whole ledger of the leaf, so it is
 * safe to repeat, in any order of events. The consumer, the nightly reconcile and the demo seed all
 * come through here.
 */
export async function rebuildLeaf(
  tx: TenantTransaction,
  key: LeafKey,
  repository: SeriesRepository = new SeriesRepository(),
): Promise<LeafRebuild> {
  await repository.lock(tx, key.wbsNodeId);
  const ledger = await repository.ledger(tx, key);
  const previous = await repository.leaf(tx, key);
  const next = changesOf(ledger);
  const base = { previous, newestAt: ledger.newestAt };
  if (
    previous !== null &&
    same(previous.claimed, next.claimed) &&
    same(previous.certified, next.certified)
  ) {
    return { ...base, outcome: 'unchanged' };
  }
  await repository.save(tx, key, next);
  return { ...base, outcome: previous === null ? 'built' : 'changed' };
}
