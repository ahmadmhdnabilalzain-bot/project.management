import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from '../database/schema/current-tenant.js';
import { tenants } from '../database/schema/tenants.js';

/**
 * A consumer's proof that it handled an event (ADR-0013 D4). Written first in the
 * consumer's own transaction, so the handler's changes and this row commit
 * together or not at all. A conflict on the key means a duplicate delivery.
 */
export const inboxEvent = pgTable(
  'inbox_event',
  {
    consumer: text('consumer').notNull(),
    eventId: uuid('event_id').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    aggregateVersion: bigint('aggregate_version', { mode: 'number' }).notNull(),
    outcome: text('outcome').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'inbox_event_pk', columns: [table.consumer, table.eventId] }),
    check('inbox_event_outcome', sql`${table.outcome} in ('applied', 'skipped_stale')`),
    index('inbox_event_tenant_id_idx').on(table.tenantId),
    index('inbox_event_processed_at_idx').on(table.processedAt),
    pgPolicy('tenant_isolation', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();
