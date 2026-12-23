/**
 * The one check of a chain, used by the daily job and by `audit:verify`: the chain's own links
 * first, then the newest anchor, which is the only thing that shows a removed tail (D-09).
 */
import type { Database } from '../database/database.js';
import type { AuditAnchor, AuditAnchorStore } from './audit-anchor-store.js';
import { verifyChainInPages, type ChainBreakReason } from './chain-verifier.js';

export const CHAIN_CHECK_OUTCOMES = [
  'intact',
  'broken',
  'shorter_than_anchor',
  'differs_from_anchor',
] as const;
export type ChainCheckOutcome = (typeof CHAIN_CHECK_OUTCOMES)[number];

export type ChainCheck = { readonly anchor?: AuditAnchor } & (
  | {
      readonly outcome: 'broken';
      readonly brokenAtSeq: number;
      readonly reason: ChainBreakReason;
    }
  | {
      readonly outcome: Exclude<ChainCheckOutcome, 'broken'>;
      readonly headSeq: number;
      readonly headHash: string;
    }
);

export interface ChainCheckOptions {
  /** `null` checks the links alone. */
  readonly anchors: AuditAnchorStore | null;
  readonly signal?: AbortSignal;
  readonly pageSize?: number;
}

export async function checkChain(
  database: Pick<Database, 'withTenant'>,
  tenantId: string,
  { anchors, signal, pageSize }: ChainCheckOptions,
): Promise<ChainCheck> {
  // Read before the chain, so the chain is read at least as late as the anchor was written. A store
  // that is down must not also hide a broken link: the chain is walked first, then the error thrown.
  let storeFailure: { error: unknown } | undefined;
  const anchor = await anchors?.newest(tenantId.toLowerCase()).catch((error: unknown) => {
    storeFailure = { error };
    return undefined;
  });
  const chain = await verifyChainInPages(database, tenantId, {
    signal,
    watchSeq: anchor?.seq,
    ...(pageSize === undefined ? {} : { pageSize }),
  });
  const compared = anchor === undefined ? {} : { anchor };
  if (!chain.ok) {
    const { brokenAtSeq, reason } = chain;
    return { outcome: 'broken', brokenAtSeq, reason, ...compared };
  }
  if (storeFailure !== undefined) {
    throw storeFailure.error;
  }
  const { headSeq, headHash } = chain;
  const head = { headSeq, headHash, ...compared };
  if (anchor !== undefined && headSeq < anchor.seq) {
    return { outcome: 'shorter_than_anchor', ...head };
  }
  if (anchor !== undefined && chain.watchedHash !== anchor.headHash) {
    return { outcome: 'differs_from_anchor', ...head };
  }
  return { outcome: 'intact', ...head };
}

/** The fields of a check that may go on a log line: ids, numbers, hashes and codes. */
export function chainCheckFields(tenantId: string, check: ChainCheck): Record<string, unknown> {
  const { anchor, ...result } = check;
  return {
    tenantId,
    ...result,
    ...(anchor && {
      anchorSeq: anchor.seq,
      anchorHeadHash: anchor.headHash,
      anchoredAt: anchor.anchoredAt.toISOString(),
    }),
  };
}
