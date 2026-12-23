/** A claim "tenant T's chain head was `headHash` at `seq`", written outside the database. */
export interface AuditAnchor {
  readonly tenantId: string;
  readonly seq: number;
  readonly headHash: string;
  readonly anchoredAt: Date;
}

/**
 * What is wrong with an object among the anchors. Every one fails the verification, except
 * `second_anchor`: the first version of the day counts, and the later one is only reported.
 */
export type AnchorFaultKind =
  | 'bad_key'
  | 'unreadable'
  | 'tenant_mismatch'
  | 'date_mismatch'
  | 'future_date'
  | 'foreign_tenant'
  | 'second_anchor';

export interface AnchorFault {
  readonly key: string;
  readonly fault: AnchorFaultKind;
}

export interface StoredAnchors {
  /** The first version of every well-formed key, of every tenant. */
  readonly anchors: readonly { readonly key: string; readonly anchor: AuditAnchor }[];
  readonly faults: readonly AnchorFault[];
}

/**
 * Port for the daily anchor of a tenant's chain head in write-once storage
 * (threat model D-09, T-28 mitigation 3), so a database administrator cannot
 * rewrite history or cut off its tail unnoticed. It holds hashes and ids only.
 * The S3 adapter is `s3-audit-anchor-store.ts`.
 */
export interface AuditAnchorStore {
  /**
   * One anchor per tenant and UTC day. A day that has one keeps it: nothing is
   * overwritten. Fails loudly when it cannot write.
   */
  put(anchor: AuditAnchor): Promise<'written' | 'already_anchored'>;
  /**
   * Every anchor in the store, not only those the database gives reason to expect. `now` is the
   * verifier's clock: a key of a later day is a fault.
   */
  read(now: Date): Promise<StoredAnchors>;
  /** Throws {@link AuditAnchorBucketNotLockedError} when the store would let an anchor be removed. */
  assertLocked(signal?: AbortSignal): Promise<void>;
}

export class AuditAnchorBucketNotLockedError extends Error {
  readonly code = 'AUDIT_ANCHOR_BUCKET_NOT_LOCKED';

  constructor(options?: { readonly cause?: unknown }) {
    super('The audit anchor bucket has no object lock. Nothing is anchored in it.', options);
    this.name = 'AuditAnchorBucketNotLockedError';
  }
}
