import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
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
    const event = parseAuditEvent(input);
    const tenantId = await currentTenant(transaction);
    await transaction.execute(
      sql`select pg_advisory_xact_lock(${chainLockKey(tenantId).toString()}::bigint)`,
    );

    // Through the function: the newest row may be one this transaction is not allowed to read.
    const { rows } = await transaction.execute<{ seq: string; hash: string }>(
      sql`select seq, hash from audit_chain_head()`,
    );
    const head = rows[0];

    const fields: AuditChainFields = {
      id: randomUUID(),
      tenantId,
      seq: Number(head?.seq ?? 0) + 1,
      prevHash: head?.hash ?? AUDIT_GENESIS_HASH,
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
      privateOrgId: event.private?.toOrgId ?? null,
      releaseKey: event.private?.releaseKey ?? null,
    };
    const hash = computeEventHash(fields);
    await transaction.insert(auditEvents).values({ ...fields, hash });
    return { seq: fields.seq, hash };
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
