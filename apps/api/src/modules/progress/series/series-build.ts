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

export interface SealedLeafChanges extends LeafChanges {
  /** True when the certified value at the data date was decided after it. */
  readonly certifiedLater: boolean;
}

/**
 * The series of a leaf as a frozen report seals it, by the rule of its tree (design §3.6): work
 * claimed up to the data date, as certified by `decidedBy`, the day it is sealed. A certified value
 * is dated by the work it certifies, not by the day of the decision as on the live curve.
 */
export function sealedChangesOf(
  ledger: LeafLedger,
  dataDate: string,
  decidedBy: string,
): SealedLeafChanges {
  const upTo = <T extends { readonly asOfDate: string }>(records: readonly T[]): T[] =>
    records.filter((record) => record.asOfDate <= dataDate);
  // In the order decided; the sort is stable, so among decisions on one claim the newest is last.
  const decisions = upTo(ledger.decisions)
    .filter((decision) => decision.decidedOn <= decidedBy)
    .sort((a, b) => a.asOfDate.localeCompare(b.asOfDate) || a.entrySeq - b.entrySeq);
  const held = decisions.at(-1);
  return {
    claimed: claimedChanges(upTo(ledger.claims)),
    certified: claimedChanges(decisions),
    certifiedLater: held !== undefined && held.decidedOn > dataDate,
  };
}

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
