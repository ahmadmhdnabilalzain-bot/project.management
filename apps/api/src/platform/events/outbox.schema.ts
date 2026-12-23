import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from '../database/schema/current-tenant.js';
import { projects } from '../database/schema/projects.js';
import { tenants } from '../database/schema/tenants.js';

/**
 * The transactional outbox (ADR-0013 D1): the only place an event is born. A
 * producer inserts a row in the same transaction as its business change; the
 * relay (role `pm_relay`) publishes it to BullMQ.
 *
 * Access: `pm_app` may only INSERT, for the bound tenant. `pm_relay` deletes rows
 * published more than 3 days ago (retention), reads and
 * leases every tenant's rows through explicit role-targeted policies on this
 * table alone. The grants live in the migration SQL, next to the role setup.
 */
export const outboxEvent = pgTable(
  'outbox_event',
  {
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().notNull(),
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id'),
    eventType: text('event_type').notNull(),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    aggregateVersion: bigint('aggregate_version', { mode: 'number' }).notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    actorType: text('actor_type').notNull(),
    actorId: uuid('actor_id'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    correlationId: text('correlation_id').notNull(),
    causationId: text('causation_id'),
    traceparent: text('traceparent'),
    tracestate: text('tracestate'),
    rulePackVersion: text('rule_pack_version'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    claimedBy: text('claimed_by'),
    claimExpiresAt: timestamp('claim_expires_at', { withTimezone: true }),
    claimCount: integer('claim_count').notNull().default(0),
    quarantinedAt: timestamp('quarantined_at', { withTimezone: true }),
  },
  (table) => [
    // Composite FK: the project must belong to the same tenant. (MATCH SIMPLE: not checked when project_id is null.)
    foreignKey({
      name: 'outbox_event_tenant_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    unique('outbox_event_seq_uq').on(table.seq),
    unique('outbox_event_one_per_change').on(
      table.aggregateType,
      table.aggregateId,
      table.aggregateVersion,
      table.eventType,
    ),
    check(
      'outbox_event_type_format',
      sql`${table.eventType} ~ '^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)+[.]v[1-9][0-9]*$'`,
    ),
    check('outbox_event_aggregate_type_format', sql`${table.aggregateType} ~ '^[a-z][a-z0-9_]*$'`),
    check('outbox_event_version_positive', sql`${table.aggregateVersion} > 0`),
    check('outbox_event_payload_is_object', sql`jsonb_typeof(${table.payload}) = 'object'`),
    check('outbox_event_payload_size', sql`pg_column_size(${table.payload}) <= 65536`),
    check(
      'outbox_event_actor_type',
      sql`${table.actorType} in ('user', 'organisation', 'device', 'system')`,
    ),
    check('outbox_event_correlation_len', sql`length(${table.correlationId}) between 1 and 128`),
    index('outbox_event_unpublished_idx')
      .on(table.seq)
      .where(sql`${table.publishedAt} is null and ${table.quarantinedAt} is null`),
    index('outbox_event_quarantined_idx')
      .on(table.quarantinedAt)
      .where(sql`${table.quarantinedAt} is not null`),
    index('outbox_event_published_at_idx')
      .on(table.publishedAt)
      .where(sql`${table.publishedAt} is not null`),
    index('outbox_event_tenant_id_idx').on(table.tenantId),
    index('outbox_event_project_id_idx')
      .on(table.projectId)
      .where(sql`${table.projectId} is not null`),
    // Producers (runtime role) may only INSERT, for the bound tenant. One equality, no OR.
    // No SELECT, UPDATE or DELETE policy or grant exists for pm_app.
    pgPolicy('tenant_isolation', {
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    // The schema owner, filling an installation's lists (P-INSTALL), for the bound tenant.
    pgPolicy('operator_insert', {
      for: 'insert',
      to: 'pm_migrator',
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    // Relay role: reads and leases every tenant's rows. Its reach is this table only (no other grant).
    pgPolicy('relay_select', { for: 'select', to: 'pm_relay', using: sql`true` }),
    pgPolicy('relay_update', {
      for: 'update',
      to: 'pm_relay',
      using: sql`true`,
      withCheck: sql`true`,
    }),
    // Retention (ADR-0013 D7): the floor of 3 days holds whatever the relay is configured with.
    pgPolicy('relay_purge', {
      for: 'delete',
      to: 'pm_relay',
      using: sql`${table.publishedAt} is not null and ${table.publishedAt} < now() - interval '3 days'`,
    }),
  ],
).enableRLS();
