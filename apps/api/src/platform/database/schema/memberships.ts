import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, envelopeColumns, inList, tenantIdColumn, tenantPolicy } from './common.js';
import { organisations } from './organisations.js';
import { MEMBERSHIP_STATUSES } from './tenancy-enums.js';
import { users } from './users.js';

/** Links a user to the organisation they work for (spec 01 §4.2 `membership`). */
export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    userId: uuid('user_id').notNull(),
    organisationId: uuid('organisation_id').notNull(),
    jobTitle: text('job_title'),
    status: text('status').notNull().default('active'),
    ...actorColumns(),
    ...envelopeColumns(),
  },
  (table) => [
    unique('memberships_tenant_id_id_unique').on(table.tenantId, table.id),
    // Partial: a soft-deleted membership must not block linking the pair again.
    uniqueIndex('memberships_user_organisation_unique')
      .on(table.tenantId, table.userId, table.organisationId)
      .where(sql`${table.deletedAt} is null`),
    index('memberships_tenant_id_idx').on(table.tenantId),
    index('memberships_organisation_idx').on(table.tenantId, table.organisationId),
    foreignKey({
      name: 'memberships_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'memberships_organisation_fk',
      columns: [table.tenantId, table.organisationId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    ...actorForeignKeys(table, 'memberships'),
    check('memberships_status_valid', inList(table.status, MEMBERSHIP_STATUSES)),
    check(
      'memberships_job_title_not_blank',
      sql`${table.jobTitle} is null or length(btrim(${table.jobTitle})) > 0`,
    ),
    check('memberships_version_positive', sql`${table.version} >= 1`),
    tenantPolicy(table),
  ],
).enableRLS();
