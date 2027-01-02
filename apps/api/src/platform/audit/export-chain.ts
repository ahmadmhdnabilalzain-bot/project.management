/**
 * The audit chain as a stream of entries, for an operator who feeds a security monitoring system
 * (GOV-25). It holds every company's entries, so it is a command on the server and never a route.
 */
import type { Database } from '../database/database.js';
import { hashedEventBody, type AuditActorType } from './audit-hash.js';
import {
  ChainVerifier,
  DEFAULT_PAGE_SIZE,
  readPage,
  type ChainBreakReason,
  type StoredAuditRow,
} from './chain-verifier.js';

/** A line of the export: exactly the fields that were hashed, and the hash. */
export interface ExportedEntry {
  readonly id: string;
  readonly tenant_id: string;
  readonly seq: number;
  readonly prev_hash: string;
  readonly occurred_at: string;
  readonly actor_type: AuditActorType;
  readonly actor_id: string | null;
  readonly acting_for_id: string | null;
  readonly action: string;
  readonly record_type: string | null;
  readonly record_id: string | null;
  readonly ip: string | null;
  readonly device_id: string | null;
  readonly app_version: string | null;
  readonly before_hash: string | null;
  readonly after_hash: string | null;
  readonly hash: string;
}

export interface ExportOptions {
  /** Entries after this number are written; 0 writes all. */
  readonly afterSeq: number;
  /** Resolves when the entry has been taken, so that a slow receiver slows the reading. */
  readonly write: (entry: ExportedEntry) => Promise<void>;
  readonly pageSize?: number;
}

export interface ExportResult {
  readonly written: number;
  /** Where the next run goes on. */
  readonly lastSeq: number;
  /** The first place the chain does not hold; `null` while every written link does. */
  readonly broken: { readonly brokenAtSeq: number; readonly reason: ChainBreakReason } | null;
}

const entryOf = (row: StoredAuditRow): ExportedEntry =>
  ({
    ...hashedEventBody(row),
    occurred_at: row.occurredAt.toISOString(),
    hash: row.hash,
  }) as ExportedEntry;

/**
 * Writes one tenant's entries after `afterSeq`, one short transaction per page, and checks the
 * links on the way. A break is reported and the export goes on: the receiver needs what is there.
 */
export async function exportChain(
  database: Pick<Database, 'withTenant'>,
  tenantIdInput: string,
  { afterSeq, write, pageSize = DEFAULT_PAGE_SIZE }: ExportOptions,
): Promise<ExportResult> {
  const tenantId = tenantIdInput.toLowerCase();
  const page = (after: number, size: number) =>
    database.withTenant(tenantId, (transaction) => readPage(transaction, tenantId, after, size));

  let verifier: ChainVerifier | null = new ChainVerifier(tenantId);
  let broken: ExportResult['broken'] = null;
  if (afterSeq > 0) {
    // The entry the receiver saw last. Without it the newest entries were removed, or never were.
    const [last] = await page(afterSeq - 1, 1);
    if (last?.seq === afterSeq) {
      verifier = new ChainVerifier(tenantId, { nextSeq: afterSeq + 1, prevHash: last.hash });
    } else {
      broken = { brokenAtSeq: afterSeq, reason: 'missing_predecessor' };
      verifier = null;
    }
  }

  let written = 0;
  let lastSeq = afterSeq;
  for (;;) {
    const rows = await page(lastSeq, pageSize);
    for (const row of rows) {
      const failure = verifier?.accept(row);
      if (failure !== undefined) {
        broken = failure;
        verifier = null;
      }
      await write(entryOf(row));
      written += 1;
      lastSeq = row.seq;
    }
    if (rows.length < pageSize) return { written, lastSeq, broken };
  }
}
