import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn, tenantPolicy } from '../../../platform/database/schema/common.js';
import { memberships } from '../../../platform/database/schema/memberships.js';
import { users } from '../../../platform/database/schema/users.js';
import { leasedJobColumns } from '../../../platform/events/consumers/leased-job-store.js';

/**
 * One request to reset a lost second factor: who asked, for whom, and what became of it. It is
 * the worker's job to do it, and the record to read when a reset did not happen.
 */
export const secondFactorResets = pgTable(
  'second_factor_reset',
  {
    ...leasedJobColumns(),
    tenantId: tenantIdColumn(),
    membershipId: uuid('membership_id').notNull(),
    userId: uuid('user_id').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    /** The provider's ids of the factors the first try found; a later try removes no other. */
    removalFactorIds: text('removal_factor_ids').array(),
    /** Set before the first removal is asked for: the factor may be gone, whatever came of it. */
    removalStarted: boolean('removal_started').notNull().default(false),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'second_factor_reset_membership_fk',
      columns: [table.tenantId, table.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'second_factor_reset_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'second_factor_reset_requested_by_fk',
      columns: [table.tenantId, table.requestedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    /** One at a time for a person: asking again answers the one already waiting. */
    uniqueIndex('second_factor_reset_open_uq')
      .on(table.tenantId, table.userId)
      .where(sql`${table.status} in ('queued', 'running')`),
    check(
      'second_factor_reset_status_valid',
      sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
    ),
    check(
      'second_factor_reset_failure_code_format',
      sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`,
    ),
    /** Never for themselves. */
    check('second_factor_reset_not_own', sql`${table.requestedBy} <> ${table.userId}`),
    tenantPolicy(table),
  ],
).enableRLS();
