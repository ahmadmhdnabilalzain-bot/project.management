/** A signed-off claim "tenant T's chain head was `headHash` at `seq`", written outside the database. */
export interface AuditAnchor {
  readonly tenantId: string;
  readonly seq: number;
  readonly headHash: string;
  readonly anchoredAt: Date;
}

/**
 * Port for the daily anchor of each tenant's chain head to write-once storage
 * (threat model D-09, T-28 mitigation 3), so a database administrator cannot
 * rewrite history silently. There is deliberately no adapter yet: ADR-0012
 * chooses the WORM store per deployment target (for example S3 Object Lock or
 * its equivalent). An adapter must refuse to overwrite an existing anchor and
 * must fail loudly when it cannot write. The scheduled job that calls `put`
 * is out of scope for this slice.
 */
export interface AuditAnchorStore {
  put(anchor: AuditAnchor): Promise<void>;
}

/** Injection token for the configured `AuditAnchorStore`. */
export const AUDIT_ANCHOR_STORE = Symbol('AUDIT_ANCHOR_STORE');
