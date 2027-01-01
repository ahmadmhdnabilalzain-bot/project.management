import { createHash, randomUUID } from 'node:crypto';
import { desc, eq, sql } from 'drizzle-orm';
import { auditEvents } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { AUDIT_GENESIS_HASH, computeEventHash, type AuditChainFields } from './audit-hash.js';
import { parseAuditEvent, type AuditEventInput } from './audit-event.js';
import { hashState } from './canonical-json.js';

/** Raised when the transaction has no tenant bound: the caller skipped `withTenant`. */
export class AuditTenantContextMissingError extends Error {
  constructor() {
    super('AuditWriter.record needs a transaction opened by withTenant.');
    this.name = 'AuditTenantContextMissingError';
  }
}

export interface AuditRecorded {
  readonly seq: number;
  readonly hash: string;
}

const LOCK_NAMESPACE = 'pm.audit.chain:';
const LOCK_KEY_OFFSET = 0;
/** Far under the 65,535 values one statement can carry. */
const ROWS_PER_INSERT = 500;

/**
 * A stable signed 64-bit key for the per-tenant advisory lock: the first eight
 * bytes of SHA-256 over a namespaced tenant id. Two tenants that collide would
 * only share a lock, never a chain.
 */
export function chainLockKey(tenantId: string): bigint {
  const digest = createHash('sha256')
    .update(LOCK_NAMESPACE + tenantId, 'utf8')
    .digest();
  return digest.readBigInt64BE(LOCK_KEY_OFFSET);
}

/**
 * Appends to the tenant's audit chain inside the caller's business transaction
 * (threat model T-28 mitigations 2 and 4).
 *
 * `record` takes the transaction-scoped advisory lock for the tenant, reads the
 * chain head, computes the next hash and inserts. Concurrent writers for one
 * tenant queue on the lock, so the chain stays linear and `seq` gapless; the
 * lock is released when the transaction ends, and a rollback consumes no `seq`.
 * Any failure throws, which rolls back the business write: there is no retry and
 * no fire-and-forget. The tenant comes from the transaction's own
 * `app.tenant_id` setting, never from the caller.
 *
 * Requires the default READ COMMITTED isolation (what `withTenant` uses): after
 * waiting for the lock, the head read must see the previous writer's commit. Under a
 * stricter level the unique `(tenant_id, seq)` index turns a stale read into an error.
 */
export class AuditWriter {
  /** `now` is the clock behind `occurred_at`: a reader that filters on it uses the same one. */
  constructor(readonly now: () => Date = () => new Date()) {}

  async record(transaction: TenantTransaction, input: AuditEventInput): Promise<AuditRecorded> {
    const [recorded] = await this.append(transaction, [input]);
    if (recorded === undefined) throw new Error('The audit event was not appended.');
    return recorded;
  }

  /** The same events `record` would append one by one, in this order, in a few statements. */
  async recordMany(
    transaction: TenantTransaction,
    inputs: readonly AuditEventInput[],
  ): Promise<void> {
    await this.append(transaction, inputs);
  }

  private async append(
    transaction: TenantTransaction,
    inputs: readonly AuditEventInput[],
  ): Promise<AuditRecorded[]> {
    if (inputs.length === 0) return [];
    const events = inputs.map((input) => parseAuditEvent(input));
    const tenantId = await currentTenant(transaction);
    await transaction.execute(
      sql`select pg_advisory_xact_lock(${chainLockKey(tenantId).toString()}::bigint)`,
    );

    const [head] = await transaction
      .select({ seq: auditEvents.seq, hash: auditEvents.hash })
      .from(auditEvents)
      .where(eq(auditEvents.tenantId, tenantId))
      .orderBy(desc(auditEvents.seq))
      .limit(1);

    let seq = head?.seq ?? 0;
    let prevHash = head?.hash ?? AUDIT_GENESIS_HASH;
    const rows = events.map((event) => {
      seq += 1;
      const fields: AuditChainFields = {
        id: randomUUID(),
        tenantId,
        seq,
        prevHash,
        // Millisecond precision, explicitly, so the hashed ISO string equals what timestamptz returns.
        occurredAt: new Date(Math.trunc(this.now().getTime())),
        actorType: event.actorType,
        actorId: event.actorId,
        actingForId: event.actingForId,
        action: event.action,
        recordType: event.recordType,
        recordId: event.recordId,
        // Always null: the client IP never goes in the audit log (ADR-0018 O6, T11). The column and
        // the key in the hash body stay so rows written before this change still verify.
        ip: null,
        deviceId: event.deviceId,
        appVersion: event.appVersion,
        beforeHash: event.before === undefined ? null : hashState(event.before),
        afterHash: event.after === undefined ? null : hashState(event.after),
      };
      prevHash = computeEventHash(fields);
      return { ...fields, hash: prevHash };
    });
    for (let from = 0; from < rows.length; from += ROWS_PER_INSERT) {
      await transaction.insert(auditEvents).values(rows.slice(from, from + ROWS_PER_INSERT));
    }
    return rows.map((row) => ({ seq: row.seq, hash: row.hash }));
  }
}

async function currentTenant(transaction: TenantTransaction): Promise<string> {
  const result = await transaction.execute<{ tenant_id: string | null }>(
    sql`select nullif(current_setting('app.tenant_id', true), '')::uuid::text as tenant_id`,
  );
  const tenantId = result.rows[0]?.tenant_id;
  if (tenantId === undefined || tenantId === null) {
    throw new AuditTenantContextMissingError();
  }
  // Lowercase, the form Postgres returns for a uuid column.
  return tenantId.toLowerCase();
}
