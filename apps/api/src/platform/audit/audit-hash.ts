import { AUDIT_GENESIS_HASH } from '../database/schema/audit-events.js';
import { canonicalJson, sha256Hex } from './canonical-json.js';

export { AUDIT_GENESIS_HASH };

export type AuditActorType = 'user' | 'system' | 'api_key';

/**
 * Every audit field that the hash covers: the whole row except `hash` itself.
 * `occurredAt` has millisecond precision (the writer truncates it), so the
 * value read back from Postgres hashes identically to the value written.
 */
export interface AuditChainFields {
  readonly id: string;
  readonly tenantId: string;
  readonly seq: number;
  readonly prevHash: string;
  readonly occurredAt: Date;
  readonly actorType: AuditActorType;
  readonly actorId: string | null;
  readonly actingForId: string | null;
  readonly action: string;
  readonly recordType: string | null;
  readonly recordId: string | null;
  /** Null on every row written since ADR-0018 O6; older rows may hold an address. Kept for hash compatibility. */
  readonly ip: string | null;
  readonly deviceId: string | null;
  readonly appVersion: string | null;
  readonly beforeHash: string | null;
  readonly afterHash: string | null;
  /** The only company that may read the row while it is private (audit-private-rows.md). */
  readonly privateOrgId?: string | null;
  /** What later opens a private row to every reader of the audit. */
  readonly releaseKey?: string | null;
}

/**
 * The exact object that is canonicalised and hashed. Keys are the column
 * names, absent values are explicit `null`. Changing this shape changes every
 * hash, so it is part of the storage contract and is pinned by golden vectors.
 */
export function hashedEventBody(fields: AuditChainFields): Record<string, unknown> {
  return {
    id: fields.id,
    tenant_id: fields.tenantId,
    seq: fields.seq,
    prev_hash: fields.prevHash,
    occurred_at: fields.occurredAt,
    actor_type: fields.actorType,
    actor_id: fields.actorId,
    acting_for_id: fields.actingForId,
    action: fields.action,
    record_type: fields.recordType,
    record_id: fields.recordId,
    ip: fields.ip,
    device_id: fields.deviceId,
    app_version: fields.appVersion,
    before_hash: fields.beforeHash,
    after_hash: fields.afterHash,
    // Only when set: rows without an owner hash exactly as they did before these existed.
    ...(fields.privateOrgId ? { private_org_id: fields.privateOrgId } : {}),
    ...(fields.releaseKey ? { release_key: fields.releaseKey } : {}),
  };
}

/**
 * `hash = SHA-256(prev_hash || canonical_json(event_without_hash))`, as
 * lowercase hex. `prev_hash` is always 64 ASCII characters, so the
 * concatenation is unambiguous.
 */
export function computeEventHash(fields: AuditChainFields): string {
  return sha256Hex(fields.prevHash + canonicalJson(hashedEventBody(fields)));
}
