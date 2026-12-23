/**
 * The one check of a chain, used by the daily job and by `audit:verify`: the chain's own links,
 * then every anchor, which is the only thing that shows a removed tail (D-09). Every anchor and
 * not only the newest: one added object must not hide the ones before it.
 */
import type { Database } from '../database/database.js';
import type {
  AnchorFault,
  AuditAnchor,
  AuditAnchorStore,
  StoredAnchors,
} from './audit-anchor-store.js';
import { verifyChainInPages, type ChainBreakReason } from './chain-verifier.js';

export const CHAIN_CHECK_OUTCOMES = [
  'intact',
  'no_anchor',
  'broken',
  'shorter_than_anchor',
  'differs_from_anchor',
  'anchor_fault',
] as const;
export type ChainCheckOutcome = (typeof CHAIN_CHECK_OUTCOMES)[number];

/** `no_anchor` is normal for the first run of an installation, and is only warned about. */
export const chainFailed = ({ outcome }: Pick<ChainCheck, 'outcome'>): boolean =>
  outcome !== 'intact' && outcome !== 'no_anchor';

/** As many faults as go on a log line. */
const LOGGED_FAULTS = 20;

export interface ChainCheck {
  readonly outcome: ChainCheckOutcome;
  /** 0 for an empty chain; absent when the chain is broken. */
  readonly headSeq?: number;
  readonly headHash?: string;
  readonly brokenAtSeq?: number;
  readonly reason?: ChainBreakReason;
  readonly anchorsCompared: number;
  /** The anchor the chain does not match. */
  readonly anchor?: AuditAnchor;
  readonly faults: readonly AnchorFault[];
}

export interface ChainCheckOptions {
  /** `null` checks the links alone. */
  readonly anchors: AuditAnchorStore | null;
  readonly signal?: AbortSignal;
  readonly pageSize?: number;
  readonly now?: Date;
}

const NOTHING: StoredAnchors = { anchors: [], faults: [] };

/** The anchors of this tenant; another tenant's, in this installation's bucket, is a fault. */
function ownAnchors(
  stored: StoredAnchors,
  tenantId: string | null,
): { own: readonly AuditAnchor[]; faults: readonly AnchorFault[] } {
  const own: AuditAnchor[] = [];
  const faults = [...stored.faults];
  for (const { key, anchor } of stored.anchors) {
    if (anchor.tenantId.toLowerCase() === tenantId?.toLowerCase()) {
      own.push(anchor);
    } else {
      faults.push({ key, fault: 'foreign_tenant' });
    }
  }
  return { own: own.sort((one, other) => one.seq - other.seq), faults };
}

function outcomeOf(
  head: number,
  hashes: ReadonlyMap<number, string>,
  own: readonly AuditAnchor[],
  faults: readonly AnchorFault[],
  compared: boolean,
): { outcome: ChainCheckOutcome; anchor?: AuditAnchor } {
  const last = own.at(-1);
  if (last !== undefined && head < last.seq) {
    return { outcome: 'shorter_than_anchor', anchor: last };
  }
  const differing = own.find((anchor) => hashes.get(anchor.seq) !== anchor.headHash);
  if (differing !== undefined) {
    return { outcome: 'differs_from_anchor', anchor: differing };
  }
  if (faults.some(({ fault }) => fault !== 'second_anchor')) {
    return { outcome: 'anchor_fault' };
  }
  return { outcome: compared && head > 0 && own.length === 0 ? 'no_anchor' : 'intact' };
}

/**
 * `tenantId` is `null` for a database without its one tenant: there is no chain to walk, and every
 * anchor in the bucket is then one that the database does not explain.
 */
export async function checkChain(
  database: Pick<Database, 'withTenant'>,
  tenantId: string | null,
  { anchors, signal, pageSize, now = new Date() }: ChainCheckOptions,
): Promise<ChainCheck> {
  // Read before the chain, so the chain is read at least as late as the anchors were written. A
  // store that is down must not also hide a broken link: the chain is walked first, then thrown.
  let storeFailure: { error: unknown } | undefined;
  const stored =
    (await anchors?.read(now).catch((error: unknown) => {
      storeFailure = { error };
      return NOTHING;
    })) ?? NOTHING;
  const { own, faults } = ownAnchors(stored, tenantId);
  const chain =
    tenantId === null
      ? { ok: true as const, headSeq: 0, headHash: '', watchedHashes: new Map<number, string>() }
      : await verifyChainInPages(database, tenantId, {
          signal,
          watchSeqs: new Set(own.map((anchor) => anchor.seq)),
          ...(pageSize === undefined ? {} : { pageSize }),
        });
  const seen = { anchorsCompared: own.length, faults };
  if (!chain.ok) {
    const { brokenAtSeq, reason } = chain;
    return { outcome: 'broken', brokenAtSeq, reason, ...seen };
  }
  if (storeFailure !== undefined) {
    throw storeFailure.error;
  }
  const { headSeq, headHash, watchedHashes } = chain;
  return {
    ...outcomeOf(headSeq, watchedHashes, own, faults, anchors !== null),
    headSeq,
    headHash,
    ...seen,
  };
}

/** The fields of a check that may go on a log line: ids, numbers, hashes, keys and codes. */
export function chainCheckFields(
  tenantId: string | null,
  check: ChainCheck,
): Record<string, unknown> {
  const { anchor, faults, ...result } = check;
  return {
    tenantId,
    ...result,
    ...(anchor && {
      anchorSeq: anchor.seq,
      anchorHeadHash: anchor.headHash,
      anchoredAt: anchor.anchoredAt.toISOString(),
    }),
    ...(faults.length > 0 && {
      faultCount: faults.length,
      faults: faults.slice(0, LOGGED_FAULTS),
    }),
  };
}
