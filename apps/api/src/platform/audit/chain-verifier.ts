import { and, asc, eq, gt } from 'drizzle-orm';
import { auditEvents } from '../database/schema/index.js';
import type { Database } from '../database/database.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import {
  AUDIT_GENESIS_HASH,
  computeEventHash,
  type AuditActorType,
  type AuditChainFields,
} from './audit-hash.js';

/** Why a chain failed verification. Codes only: no data values reach a log. */
export type ChainBreakReason =
  | 'seq_gap'
  | 'seq_out_of_order'
  | 'tenant_mismatch'
  | 'prev_hash_mismatch'
  | 'hash_mismatch'
  | 'missing_predecessor';

export type ChainVerification =
  | { readonly ok: true; readonly headSeq: number; readonly headHash: string }
  | { readonly ok: false; readonly brokenAtSeq: number; readonly reason: ChainBreakReason };

/** A stored audit row as the verifier needs it: the hashed fields plus the stored `hash`. */
export interface StoredAuditRow extends AuditChainFields {
  readonly hash: string;
}

/** The structured-log surface the verifier needs. A `PinoLogger` or a `pino` logger satisfies it. */
export interface AuditLogSink {
  info(object: Record<string, unknown>, message: string): void;
  error(object: Record<string, unknown>, message: string): void;
}

export interface VerifyChainOptions {
  /**
   * Verify only from this `seq`. The row before it is trusted as the starting
   * point, so the check proves the stretch from `fromSeq` is internally
   * consistent and linked to that row, not that the earlier rows are intact.
   */
  readonly fromSeq?: number;
  readonly logger?: AuditLogSink;
  /** Rows read per query. Defaults to {@link DEFAULT_PAGE_SIZE}; tests lower it to cross page boundaries. */
  readonly pageSize?: number;
}

export const DEFAULT_PAGE_SIZE = 1000;
const FIRST_SEQ = 1;

/**
 * Checks rows one at a time, in `seq` order, against the chain rules. Pure:
 * the database reader below feeds it, and the unit tests feed it directly.
 *
 * A truncated tail (the newest rows deleted) is not detectable from the table
 * alone, which is why the head is anchored to WORM storage (D-09). Compare the
 * returned `headSeq` and `headHash` with the latest anchor.
 */
export class ChainVerifier {
  private expectedSeq: number;
  private expectedPrevHash: string;
  private headSeq: number;
  private readonly tenantId: string;

  constructor(
    tenantId: string,
    start: { readonly nextSeq: number; readonly prevHash: string } = {
      nextSeq: FIRST_SEQ,
      prevHash: AUDIT_GENESIS_HASH,
    },
  ) {
    this.tenantId = tenantId.toLowerCase();
    this.expectedSeq = start.nextSeq;
    this.expectedPrevHash = start.prevHash;
    this.headSeq = start.nextSeq - 1;
  }

  /** Returns the failure for this row, or `undefined` while the chain holds. */
  accept(row: StoredAuditRow): { brokenAtSeq: number; reason: ChainBreakReason } | undefined {
    if (row.seq < this.expectedSeq) {
      return { brokenAtSeq: row.seq, reason: 'seq_out_of_order' };
    }
    if (row.seq > this.expectedSeq) {
      // The first missing seq is where the chain breaks.
      return { brokenAtSeq: this.expectedSeq, reason: 'seq_gap' };
    }
    if (row.tenantId.toLowerCase() !== this.tenantId) {
      return { brokenAtSeq: row.seq, reason: 'tenant_mismatch' };
    }
    if (row.prevHash !== this.expectedPrevHash) {
      return { brokenAtSeq: row.seq, reason: 'prev_hash_mismatch' };
    }
    if (computeEventHash(row) !== row.hash) {
      return { brokenAtSeq: row.seq, reason: 'hash_mismatch' };
    }
    this.expectedSeq = row.seq + 1;
    this.expectedPrevHash = row.hash;
    this.headSeq = row.seq;
    return undefined;
  }

  result(): { headSeq: number; headHash: string } {
    return { headSeq: this.headSeq, headHash: this.expectedPrevHash };
  }
}

/**
 * Verifies a tenant's chain inside a tenant transaction (so RLS applies) and
 * logs the outcome with identifiers and codes only (T-28 mitigation 7).
 */
export async function verifyChain(
  transaction: TenantTransaction,
  tenantIdInput: string,
  options: VerifyChainOptions = {},
): Promise<ChainVerification> {
  // Rows come back from Postgres in lowercase; normalise once so an operator's
  // uppercase UUID does not raise a false `tenant_mismatch`.
  const tenantId = tenantIdInput.toLowerCase();
  const fromSeq = options.fromSeq ?? FIRST_SEQ;
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const outcome = await readAndVerify(transaction, tenantId, fromSeq, pageSize);
  if (outcome.ok) {
    options.logger?.info(
      {
        event: 'audit.chain.verified',
        tenantId,
        fromSeq,
        headSeq: outcome.headSeq,
        headHash: outcome.headHash,
      },
      'Audit chain verified',
    );
  } else {
    options.logger?.error(
      {
        event: 'audit.chain.broken',
        tenantId,
        fromSeq,
        brokenAtSeq: outcome.brokenAtSeq,
        reason: outcome.reason,
      },
      'Audit chain verification failed',
    );
  }
  return outcome;
}

/** A verification that was asked to stop before the end of the chain: it proves nothing. */
export class AuditVerificationInterruptedError extends Error {
  readonly code = 'AUDIT_VERIFICATION_INTERRUPTED';

  constructor() {
    super('The audit chain verification was stopped before it reached the head.');
    this.name = 'AuditVerificationInterruptedError';
  }
}

export interface PagedVerifyOptions {
  readonly pageSize?: number;
  /** Stops between two pages. */
  readonly signal?: AbortSignal | undefined;
  /** Also report the stored hashes of these entries, to compare them with the anchors. */
  readonly watchSeqs?: ReadonlySet<number> | undefined;
}

export type PagedVerification = ChainVerification & {
  /** The hash of each watched entry the chain has. */
  readonly watchedHashes: ReadonlyMap<number, string>;
};

/**
 * Verifies a whole chain with one short tenant transaction per page, so a long chain holds no
 * snapshot open. Rows are only ever appended, in `seq` order, so pages read at different moments
 * still join up.
 */
export async function verifyChainInPages(
  database: Pick<Database, 'withTenant'>,
  tenantIdInput: string,
  { pageSize = DEFAULT_PAGE_SIZE, signal, watchSeqs }: PagedVerifyOptions = {},
): Promise<PagedVerification> {
  const tenantId = tenantIdInput.toLowerCase();
  const watchedHashes = new Map<number, string>();
  const outcome = await verifyPages(
    (afterSeq) => {
      if (signal?.aborted === true) {
        throw new AuditVerificationInterruptedError();
      }
      return database.withTenant(tenantId, (transaction) =>
        readPage(transaction, tenantId, afterSeq, pageSize),
      );
    },
    new ChainVerifier(tenantId),
    0,
    pageSize,
    (row) => {
      if (watchSeqs?.has(row.seq) === true) {
        watchedHashes.set(row.seq, row.hash);
      }
    },
  );
  return { ...outcome, watchedHashes };
}

async function readAndVerify(
  transaction: TenantTransaction,
  tenantId: string,
  fromSeq: number,
  pageSize: number,
): Promise<ChainVerification> {
  let verifier: ChainVerifier;
  if (fromSeq <= FIRST_SEQ) {
    verifier = new ChainVerifier(tenantId);
  } else {
    const [predecessor] = await transaction
      .select({ hash: auditEvents.hash })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.seq, fromSeq - 1)));
    if (predecessor === undefined) {
      return { ok: false, brokenAtSeq: fromSeq - 1, reason: 'missing_predecessor' };
    }
    verifier = new ChainVerifier(tenantId, { nextSeq: fromSeq, prevHash: predecessor.hash });
  }

  return verifyPages(
    (afterSeq) => readPage(transaction, tenantId, afterSeq, pageSize),
    verifier,
    fromSeq - 1,
    pageSize,
  );
}

/** One page of a tenant's entries after `afterSeq`, in order. */
export async function readPage(
  transaction: TenantTransaction,
  tenantId: string,
  afterSeq: number,
  pageSize: number,
): Promise<StoredAuditRow[]> {
  const page = await transaction
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.tenantId, tenantId), gt(auditEvents.seq, afterSeq)))
    .orderBy(asc(auditEvents.seq))
    .limit(pageSize);
  return page.map((row) => ({ ...row, actorType: row.actorType as AuditActorType }));
}

/** Reads pages after `afterSeq`, checking each row, until the chain ends or breaks. */
async function verifyPages(
  nextPage: (afterSeq: number) => Promise<StoredAuditRow[]>,
  verifier: ChainVerifier,
  startAfterSeq: number,
  pageSize: number,
  seen?: (row: StoredAuditRow) => void,
): Promise<ChainVerification> {
  let afterSeq = startAfterSeq;
  for (;;) {
    const page = await nextPage(afterSeq);
    for (const row of page) {
      const failure = verifier.accept(row);
      if (failure !== undefined) {
        return { ok: false, ...failure };
      }
      seen?.(row);
    }
    const last = page.at(-1);
    if (last === undefined || page.length < pageSize) {
      return { ok: true, ...verifier.result() };
    }
    afterSeq = last.seq;
  }
}
