import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { COMPANY_ROLE_IDS } from '@pm/policy';
import { inList, tenantIdColumn, tenantPolicy } from './common.js';
import { memberships } from './memberships.js';
import { users } from './users.js';

/**
 * A role a person holds in a company, outside any project (RULINGS 15). The list is closed. That
 * a host-only role sits in the host company is enforced by a trigger of the migration. Whether a
 * guest's roles count is read on every request (`findCompanyGrant`), not stored here.
 */
export const organisationMemberRoles = pgTable(
  'organisation_member_roles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    membershipId: uuid('membership_id').notNull(),
    roleKey: text('role_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by'),
  },
  (table) => [
    unique('organisation_member_roles_tenant_id_id_unique').on(table.tenantId, table.id),
    uniqueIndex('organisation_member_roles_member_role_unique').on(
      table.tenantId,
      table.membershipId,
      table.roleKey,
    ),
    index('organisation_member_roles_tenant_id_idx').on(table.tenantId),
    foreignKey({
      name: 'organisation_member_roles_membership_fk',
      columns: [table.tenantId, table.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'organisation_member_roles_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('organisation_member_roles_role_key_valid', inList(table.roleKey, COMPANY_ROLE_IDS)),
    tenantPolicy(table),
  ],
).enableRLS();
