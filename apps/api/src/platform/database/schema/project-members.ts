import { COMPANY_ONLY_ROLE_IDS } from '@pm/policy';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, envelopeColumns, tenantIdColumn, tenantPolicy, inList } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { participants } from './participants.js';
import { users } from './users.js';

const pmChat = pgRole('pm_chat').existing();

/**
 * A user's seat on one project, acting for one participant (spec 01 §4.2
 * `project_member`). The composite key to `participants` makes the database
 * refuse a member whose project differs from the participant's project.
 */
export const projectMembers = pgTable(
  'project_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    userId: uuid('user_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    /**
     * Always `user`. With the composite key below it makes the database refuse a
     * seat for a record-only participant, and refuse turning a seated
     * participant record-only (spec 01 R-62).
     */
    participantAccessMode: text('participant_access_mode').notNull().default('user'),
    ...actorColumns(),
    ...envelopeColumns(),
  },
  (table) => [
    unique('project_members_tenant_id_id_unique').on(table.tenantId, table.id),
    // Partial: a soft-deleted seat must not block seating the user on the project again.
    uniqueIndex('project_members_project_user_unique')
      .on(table.tenantId, table.projectId, table.userId)
      .where(sql`${table.deletedAt} is null`),
    index('project_members_tenant_id_idx').on(table.tenantId),
    index('project_members_user_idx').on(table.tenantId, table.userId),
    index('project_members_participant_idx').on(table.tenantId, table.participantId),
    foreignKey({
      name: 'project_members_participant_fk',
      columns: [table.tenantId, table.projectId, table.participantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }),
    foreignKey({
      name: 'project_members_participant_user_mode_fk',
      columns: [table.tenantId, table.participantId, table.participantAccessMode],
      foreignColumns: [participants.tenantId, participants.id, participants.accessMode],
    }),
    check('project_members_participant_is_user', sql`${table.participantAccessMode} = 'user'`),
    foreignKey({
      name: 'project_members_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    ...actorForeignKeys(table, 'project_members'),
    check('project_members_version_positive', sql`${table.version} >= 1`),
    tenantPolicy(table),
    // ADR-0020: the chat reach trigger checks that the person it admits holds this seat (R10).
    pgPolicy('project_members_pm_chat_read', {
      as: 'permissive',
      for: 'select',
      to: pmChat,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

/**
 * A role assigned to a project member, with optional ABAC conditions (spec 01
 * §3.1, §3.2). `role_key` names a role template; the role catalogue is a later
 * slice, so only its shape is checked here. `abac_conditions` is a JSON object
 * whose condition codes (A1 to A8) the policy service interprets.
 */
export const projectMemberRoles = pgTable(
  'project_member_roles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectMemberId: uuid('project_member_id').notNull(),
    roleKey: text('role_key').notNull(),
    abacConditions: jsonb('abac_conditions')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by'),
  },
  (table) => [
    unique('project_member_roles_tenant_id_id_unique').on(table.tenantId, table.id),
    // One grant of a role per seat. The table has no soft delete (revocation arrives with the policy slice), so this is a plain unique index.
    uniqueIndex('project_member_roles_member_role_unique').on(
      table.tenantId,
      table.projectMemberId,
      table.roleKey,
    ),
    index('project_member_roles_tenant_id_idx').on(table.tenantId),
    index('project_member_roles_member_idx').on(table.tenantId, table.projectMemberId),
    foreignKey({
      name: 'project_member_roles_member_fk',
      columns: [table.tenantId, table.projectMemberId],
      foreignColumns: [projectMembers.tenantId, projectMembers.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'project_member_roles_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('project_member_roles_role_key_format', sql`${table.roleKey} ~ '^[a-z][a-z0-9_]*$'`),
    // Held in `organisation_member_roles` alone (RULINGS 15). The staff roles may be in both.
    check(
      'project_member_roles_not_company_role',
      sql`not (${inList(table.roleKey, COMPANY_ONLY_ROLE_IDS)})`,
    ),
    check(
      'project_member_roles_abac_is_object',
      sql`jsonb_typeof(${table.abacConditions}) = 'object'`,
    ),
    tenantPolicy(table),
  ],
).enableRLS();
