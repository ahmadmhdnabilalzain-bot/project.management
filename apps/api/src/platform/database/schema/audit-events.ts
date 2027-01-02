import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  pgRole,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';

const pmApp = pgRole('pm_app').existing();
const pmSeal = pgRole('pm_seal').existing();

/** Length of a SHA-256 digest in hex. */
export const HASH_HEX_LENGTH = 64;

// Raw SQL on purpose: a bound parameter is not allowed inside a CHECK constraint.
const hexHashPattern = sql.raw(`'^[0-9a-f]{${String(HASH_HEX_LENGTH)}}$'`);
const genesisHashSql = sql.raw(`'${'0'.repeat(HASH_HEX_LENGTH)}'`);

/** `prev_hash` of the first event in every tenant chain: 64 zeros. */
export const AUDIT_GENESIS_HASH = '0'.repeat(HASH_HEX_LENGTH);

/**
 * The append-only, tamper-evident audit log (spec 01 R-11, R-12; threat model T-28).
 *
 * One hash chain per tenant: `hash = SHA-256(prev_hash || canonical_json(event
 * without hash))`, with `seq` gapless per tenant. The columns follow R-12:
 * actor, acting-for, action, record, time (UTC), IP, device, app version, and
 * the before and after hashes. Personal-data values are never stored here
 * (D-14): only identifiers, codes and SHA-256 digests. States and free text
 * are hashed by the caller of `AuditWriter.record`, never persisted.
 *
 * `actor_id`, `acting_for_id` and `record_id` carry no foreign key: the log
 * must outlive the rows it describes, and the user and organisation tables
 * arrive with the tenancy slice.
 *
 * Privileges: the application role has SELECT and INSERT only (the migration
 * revokes the rest), and row-level security scopes both to the current tenant.
 */
export const auditEvents = pgTable(
  'audit_event',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    prevHash: char('prev_hash', { length: HASH_HEX_LENGTH }).notNull(),
    hash: char('hash', { length: HASH_HEX_LENGTH }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    /** `user`, `system` or `api_key`. A system actor has no `actor_id`. */
    actorType: text('actor_type').notNull(),
    actorId: uuid('actor_id'),
    /** The principal the actor acted for under a delegation (spec 01 R-7). */
    actingForId: uuid('acting_for_id'),
    /** A dotted lowercase action code such as `document.approve`. */
    action: text('action').notNull(),
    recordType: text('record_type'),
    recordId: uuid('record_id'),
    /**
     * Always null since ADR-0018 O6 and T11: the client IP never goes in the audit log (the
     * `audit_event_ip_null` check). The column stays because the hash body covers it, so rows
     * written before that rule still verify. Older rows may hold an address, exactly as hashed.
     */
    ip: text('ip'),
    /** An opaque device identifier, never a user-agent string. */
    deviceId: text('device_id'),
    appVersion: text('app_version'),
    beforeHash: char('before_hash', { length: HASH_HEX_LENGTH }),
    afterHash: char('after_hash', { length: HASH_HEX_LENGTH }),
    /** The only company that reads the row until `release_key` is released (audit-private-rows.md). */
    privateOrgId: uuid('private_org_id'),
    releaseKey: uuid('release_key'),
  },
  (table) => [
    uniqueIndex('audit_event_tenant_seq_uq').on(table.tenantId, table.seq),
    index('audit_event_tenant_record_idx').on(table.tenantId, table.recordType, table.recordId),
    index('audit_event_tenant_occurred_idx').on(table.tenantId, table.occurredAt),
    check('audit_event_seq_positive', sql`${table.seq} >= 1`),
    check('audit_event_hash_format', sql`${table.hash} ~ ${hexHashPattern}`),
    check('audit_event_prev_hash_format', sql`${table.prevHash} ~ ${hexHashPattern}`),
    check(
      'audit_event_genesis_prev_hash',
      sql`${table.seq} > 1 or ${table.prevHash} = ${genesisHashSql}`,
    ),
    check(
      'audit_event_state_hash_format',
      sql`(${table.beforeHash} is null or ${table.beforeHash} ~ ${hexHashPattern}) and (${table.afterHash} is null or ${table.afterHash} ~ ${hexHashPattern})`,
    ),
    check('audit_event_actor_type', sql`${table.actorType} in ('user', 'system', 'api_key')`),
    check(
      'audit_event_actor_consistent',
      sql`(${table.actorType} = 'system') = (${table.actorId} is null)`,
    ),
    check(
      'audit_event_record_consistent',
      sql`(${table.recordType} is null) = (${table.recordId} is null)`,
    ),
    check(
      'audit_event_action_format',
      sql`${table.action} ~ '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)*$' and length(${table.action}) <= 100`,
    ),
    check(
      'audit_event_record_type_format',
      sql`${table.recordType} is null or ${table.recordType} ~ '^[a-z][a-z0-9_]*$'`,
    ),
    check(
      'audit_event_ip_format',
      sql`${table.ip} is null or (${table.ip} ~ '^[0-9a-fA-F:.]+$' and length(${table.ip}) <= 45)`,
    ),
    check('audit_event_ip_null', sql`${table.ip} is null`),
    check(
      'audit_event_device_id_format',
      sql`${table.deviceId} is null or ${table.deviceId} ~ '^[A-Za-z0-9._:-]{1,128}$'`,
    ),
    check(
      'audit_event_app_version_format',
      sql`${table.appVersion} is null or ${table.appVersion} ~ '^[A-Za-z0-9._+-]{1,64}$'`,
    ),
    check(
      'audit_event_release_needs_owner',
      sql`${table.releaseKey} is null or ${table.privateOrgId} is not null`,
    ),
    // Restrictive and for the application alone: the daily verification reads every row.
    pgPolicy('private_rows', {
      as: 'restrictive',
      for: 'select',
      to: pmApp,
      // One CASE: no owner, the owner, else released. Policies hold no OR (RULINGS R9).
      using: sql`case when ${table.privateOrgId} is null then true when ${table.privateOrgId} = ${currentPartyOrgId} then true else exists (select 1 from audit_release r where r.tenant_id = ${table.tenantId} and r.release_key = ${table.releaseKey}) end`,
    }),
    pgPolicy('tenant_isolation_select', {
      for: 'select',
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    pgPolicy('tenant_isolation_insert', {
      for: 'insert',
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

/**
 * Release keys of private audit rows: once a key is here, its rows read like any other. Append
 * only; the application reads it and never writes it.
 */
export const auditReleases = pgTable(
  'audit_release',
  {
    tenantId: uuid('tenant_id').notNull(),
    releaseKey: uuid('release_key').notNull(),
    releasedAt: timestamp('released_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.releaseKey] }),
    pgPolicy('tenant_isolation_select', {
      for: 'select',
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    // The opening of a tender releases its bidders' rows (`write_opened_rows`).
    pgPolicy('definer_insert', {
      for: 'insert',
      to: pmSeal,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();
