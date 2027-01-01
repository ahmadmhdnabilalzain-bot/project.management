import type { BlockerCauseClass, BlockerSummary } from '@pm/contracts';
import type { Blocker, BlockerStatus } from './blocker.model.js';

/** What `summary` and `listForActivity` answer, worked out from the rows the caller may see. */

/** One open blocker as a count needs it. */
export interface CountedBlocker {
  readonly blockingOrgId: string;
  readonly locationId: string | null;
  readonly causeClass: BlockerCauseClass;
  readonly neededBy: string;
  /** The Dubai date it was raised on. */
  readonly raisedOn: string;
}

/** A blocker on a place or activity: ids and facts, never its words (design section 5). */
export interface ActivityBlocker {
  readonly id: string;
  readonly ref: string;
  readonly status: BlockerStatus;
  readonly blockingOrgId: string;
  readonly blockedOrgId: string;
  readonly neededBy: string;
  readonly impactLevel: Blocker['impactLevel'];
}

export interface ActivityQuery {
  readonly wbsNodeId?: string | undefined;
  /** The place and everything under it. */
  readonly locationId?: string | undefined;
  /** Open and resolved when not given. */
  readonly statuses?: readonly BlockerStatus[] | undefined;
  readonly limit: number;
}

export const MAX_ACTIVITY_ROWS = 100;

const DAY_MS = 86_400_000;

function tally<K>(
  rows: readonly CountedBlocker[],
  asOf: string,
  keyOf: (row: CountedBlocker) => K,
) {
  const groups = new Map<K, { open: number; late: number }>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key) ?? { open: 0, late: 0 };
    group.open += 1;
    if (row.neededBy < asOf) group.late += 1;
    groups.set(key, group);
  }
  return [...groups];
}

export function summarise(rows: readonly CountedBlocker[], asOf: string): BlockerSummary {
  const ages = rows.map((row) => (Date.parse(asOf) - Date.parse(row.raisedOn)) / DAY_MS);
  return {
    asOf,
    open: rows.length,
    lateAgainstNeededBy: rows.filter((row) => row.neededBy < asOf).length,
    byBlockingOrg: tally(rows, asOf, (row) => row.blockingOrgId).map(([organisationId, n]) => ({
      organisationId,
      ...n,
    })),
    byLocation: tally(rows, asOf, (row) => row.locationId).map(([locationId, n]) => ({
      locationId,
      ...n,
    })),
    byCauseClass: tally(rows, asOf, (row) => row.causeClass).map(([causeClass, n]) => ({
      causeClass,
      ...n,
    })),
    oldestAgeDays: rows.length === 0 ? null : Math.max(0, ...ages),
  };
}
