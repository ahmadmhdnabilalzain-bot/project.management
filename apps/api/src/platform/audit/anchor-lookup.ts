import { and, eq, sql } from 'drizzle-orm';
import { auditEvents } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { type AuditActorType, computeEventHash } from './audit-hash.js';
import { hashState } from './canonical-json.js';

/** `missing`: no such event was recorded. `mismatch`: the trail around it does not hold. */
export type AnchorFound = 'match' | 'mismatch' | 'missing';

export interface AnchoredEvent {
  readonly action: string;
  readonly recordType: string;
  readonly recordId: string;
  /** Exactly what was passed to `AuditWriter.record` as `after`. */
  readonly after: Record<string, unknown>;
}

/**
 * Whether the audit chain holds this event, and whether the event and its link to the one before
 * it are intact (signatures design 5.4, step 8). Answers a verdict only and exposes no audit row.
 * It is not a check of the whole chain: `verifyChain` is.
 */
export async function findAnchor(
  tx: TenantTransaction,
  event: AnchoredEvent,
): Promise<AnchorFound> {
  const rows = await tx
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.recordType, event.recordType),
        eq(auditEvents.recordId, event.recordId),
        eq(auditEvents.action, event.action),
      ),
    );
  if (rows.length === 0) return 'missing';
  const afterHash = hashState(event.after);
  const found = rows.find((row) => row.afterHash === afterHash);
  if (found === undefined) return 'mismatch';
  const intact =
    computeEventHash({ ...found, actorType: found.actorType as AuditActorType }) === found.hash;
  // Through the function: the row before may be another company's private one.
  const before = await tx.execute<{ hash: string | null }>(
    sql`select audit_chain_hash(${found.seq - 1}) as hash`,
  );
  const linked = found.seq === 1 || before.rows[0]?.hash === found.prevHash;
  return intact && linked ? 'match' : 'mismatch';
}
