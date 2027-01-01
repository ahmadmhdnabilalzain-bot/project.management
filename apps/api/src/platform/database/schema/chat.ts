/**
 * Conversations and their members (ADR-0020, slice M21-1a). Class MBR: the project scope, plus a
 * restrictive policy per command that asks the definer functions of the migration whether the
 * caller is a member. Who may be admitted is the trigger `chat_member_reach` (L-055 j).
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from './common.js';
import { currentParticipantId, currentProjectId, currentUserId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { participants } from './participants.js';
import { projects } from './projects.js';
import { users } from './users.js';

export const CHAT_CONVERSATION_KINDS = ['dm', 'channel'] as const;
export const CHAT_CONVERSATION_STATES = ['open', 'frozen', 'archived'] as const;
export const CHAT_MEMBER_ROLES = ['member', 'admin'] as const;

const pmApp = pgRole('pm_app').existing();
/** NOLOGIN owner of the chat definer functions (RULINGS section 3). */
const pmChat = pgRole('pm_chat').existing();

const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

interface Scoped {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

const inScope = (table: Scoped): SQL =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

const tenantProjectScope = (table: Scoped) =>
  pgPolicy('tenant_project_scope', {
    as: 'permissive',
    for: 'all',
    to: pmApp,
    using: inScope(table),
    withCheck: inScope(table),
  });

const definerRead = (name: string, table: Scoped) =>
  pgPolicy(name, { as: 'permissive', for: 'select', to: pmChat, using: inScope(table) });

/** One restrictive policy per command, all TO pm_app so that they never bind pm_chat. */
const membershipPolicies = (member: SQL, insert: SQL) => [
  pgPolicy('mbr_membership', { as: 'restrictive', for: 'select', to: pmApp, using: member }),
  pgPolicy('mbr_membership_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: insert,
  }),
  pgPolicy('mbr_membership_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: member,
    withCheck: member,
  }),
  pgPolicy('mbr_membership_delete', { as: 'restrictive', for: 'delete', to: pmApp, using: member }),
];

export const chatConversations = pgTable(
  'chat_conversation',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind').notNull(),
    /** A channel's name. A direct message has none: its label is the other person. */
    title: text('title'),
    state: text('state').notNull().default('open'),
    /** The two user ids of a direct message, smaller first: one conversation per pair. */
    dmKey: text('dm_key'),
    createdBy: uuid('created_by').notNull(),
    createdByParticipantId: uuid('created_by_participant_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('chat_conversation_scope_uq').on(table.tenantId, table.projectId, table.id),
    unique('chat_conversation_dm_uq').on(table.tenantId, table.projectId, table.dmKey),
    foreignKey({
      name: 'chat_conversation_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'chat_conversation_creator_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'chat_conversation_creator_party_fk',
      columns: [table.tenantId, table.projectId, table.createdByParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }),
    check('chat_conversation_kind_valid', inList(table.kind, CHAT_CONVERSATION_KINDS)),
    check('chat_conversation_state_valid', inList(table.state, CHAT_CONVERSATION_STATES)),
    check(
      'chat_conversation_dm_key_by_kind',
      sql`(${table.kind} = 'dm') = (${table.dmKey} is not null)`,
    ),
    check(
      'chat_conversation_dm_key_shape',
      sql`${table.dmKey} ~ ${sql.raw(`'^${UUID_PATTERN}:${UUID_PATTERN}$'`)} and split_part(${table.dmKey}, ':', 1) < split_part(${table.dmKey}, ':', 2)`,
    ),
    check(
      'chat_conversation_dm_has_creator',
      sql`${table.createdBy}::text in (split_part(${table.dmKey}, ':', 1), split_part(${table.dmKey}, ':', 2))`,
    ),
    check(
      'chat_conversation_title_by_kind',
      sql`(${table.kind} = 'channel') = (${table.title} is not null)`,
    ),
    check(
      'chat_conversation_title_length',
      sql`char_length(btrim(${table.title})) between 1 and 120`,
    ),
    tenantProjectScope(table),
    definerRead('chat_conversation_pm_chat_read', table),
    ...membershipPolicies(
      sql`chat_is_member(${table.id})`,
      sql`${table.createdBy} = ${currentUserId} and ${table.createdByParticipantId} = ${currentParticipantId}`,
    ),
  ],
).enableRLS();

export const chatMembers = pgTable(
  'chat_member',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id').notNull(),
    /** The company the person was admitted for. A seat for another company is not this member. */
    participantId: uuid('participant_id').notNull(),
    role: text('role').notNull().default('member'),
    addedBy: uuid('added_by').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp('left_at', { withTimezone: true }),
    lastReadSeq: bigint('last_read_seq', { mode: 'number' }).notNull().default(0),
    receiptsVisible: boolean('receipts_visible').notNull().default(true),
    mutedUntil: timestamp('muted_until', { withTimezone: true }),
  },
  (table) => [
    primaryKey({
      name: 'chat_member_pk',
      columns: [table.tenantId, table.conversationId, table.userId],
    }),
    index('chat_member_user_idx').on(table.tenantId, table.projectId, table.userId),
    foreignKey({
      name: 'chat_member_conversation_fk',
      columns: [table.tenantId, table.projectId, table.conversationId],
      foreignColumns: [
        chatConversations.tenantId,
        chatConversations.projectId,
        chatConversations.id,
      ],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_member_user_fk',
      columns: [table.tenantId, table.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'chat_member_party_fk',
      columns: [table.tenantId, table.projectId, table.participantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }),
    foreignKey({
      name: 'chat_member_added_by_fk',
      columns: [table.tenantId, table.addedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('chat_member_role_valid', inList(table.role, CHAT_MEMBER_ROLES)),
    check('chat_member_last_read_not_negative', sql`${table.lastReadSeq} >= 0`),
    tenantProjectScope(table),
    definerRead('chat_member_pm_chat_read', table),
    ...membershipPolicies(
      sql`chat_is_member(${table.conversationId})`,
      sql`chat_may_add_member(${table.conversationId}, ${table.userId}) and ${table.addedBy} = ${currentUserId}`,
    ),
  ],
).enableRLS();
