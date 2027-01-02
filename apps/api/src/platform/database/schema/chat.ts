/**
 * Conversations and their members (ADR-0020, slice M21-1a). Class MBR: the project scope, plus a
 * restrictive policy per command that asks the definer functions of the migration whether the
 * caller is a member. Who may be admitted is the trigger `chat_member_reach` (L-055 j).
 */
import { CHAT_MEMBER_ROLES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from './common.js';
import { currentParticipantId, currentUserId } from './current-scope.js';
import {
  definerClose,
  definerRead,
  definerWrite,
  membershipPolicies,
  tenantProjectScope,
  auditorRead,
} from './chat-policies.js';
import { participants } from './participants.js';
import { projects } from './projects.js';
import { users } from './users.js';

export const CHAT_CONVERSATION_KINDS = ['dm', 'channel'] as const;
export const CHAT_CONVERSATION_STATES = ['open', 'frozen', 'archived'] as const;

const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const SEAT_PATTERN = `${UUID_PATTERN}:${UUID_PATTERN}`;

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
    /** The three gapless counters, taken under a lock on this row (ADR-0020 D2). */
    nextSeq: bigint('next_seq', { mode: 'number' }).notNull().default(1),
    nextChainNo: bigint('next_chain_no', { mode: 'number' }).notNull().default(1),
    nextChangeNo: bigint('next_change_no', { mode: 'number' }).notNull().default(1),
    chainHead: text('chain_head'),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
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
    // Two seats, "user:participant|user:participant", of two different people, in a stable order.
    check(
      'chat_conversation_dm_key_shape',
      sql`${table.dmKey} ~ ${sql.raw(`'^${SEAT_PATTERN}[|]${SEAT_PATTERN}$'`)} and split_part(${table.dmKey}, '|', 1) < split_part(${table.dmKey}, '|', 2) and split_part(split_part(${table.dmKey}, '|', 1), ':', 1) <> split_part(split_part(${table.dmKey}, '|', 2), ':', 1)`,
    ),
    check(
      'chat_conversation_dm_has_creator',
      sql`${table.createdBy}::text || ':' || ${table.createdByParticipantId}::text in (split_part(${table.dmKey}, '|', 1), split_part(${table.dmKey}, '|', 2))`,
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
    auditorRead(table),
    definerClose('chat_conversation_pm_chat_close', table),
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
    // One row for each seat a person ever held in the conversation, one of them present at most.
    primaryKey({
      name: 'chat_member_pk',
      columns: [table.tenantId, table.conversationId, table.userId, table.participantId],
    }),
    uniqueIndex('chat_member_present_uq')
      .on(table.tenantId, table.conversationId, table.userId)
      .where(sql`${table.leftAt} is null`),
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

/**
 * The messages a company reads in a conversation (ADR-0020 D4): those numbered from `fromSeq` up
 * to `toSeq`, one window for each time the company was there. The database writes it as members
 * come and go (M21-3a), and no runtime role writes it.
 */
export const chatCompanyWindows = pgTable(
  'chat_company_window',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    fromSeq: bigint('from_seq', { mode: 'number' }).notNull(),
    fromAt: timestamp('from_at', { withTimezone: true }).notNull().defaultNow(),
    /** The first number no longer read; `null` while the company is there. */
    toSeq: bigint('to_seq', { mode: 'number' }),
    toAt: timestamp('to_at', { withTimezone: true }),
    /** The same window on the chain of entries, which numbers each text as it is written. */
    fromChainNo: bigint('from_chain_no', { mode: 'number' }).notNull(),
    toChainNo: bigint('to_chain_no', { mode: 'number' }),
  },
  (table) => [
    primaryKey({
      name: 'chat_company_window_pk',
      columns: [table.conversationId, table.participantId, table.fromAt],
    }),
    uniqueIndex('chat_company_window_open_uq')
      .on(table.tenantId, table.conversationId, table.participantId)
      .where(sql`${table.toSeq} is null`),
    foreignKey({
      name: 'chat_company_window_conversation_fk',
      columns: [table.tenantId, table.projectId, table.conversationId],
      foreignColumns: [
        chatConversations.tenantId,
        chatConversations.projectId,
        chatConversations.id,
      ],
    }),
    foreignKey({
      name: 'chat_company_window_party_fk',
      columns: [table.tenantId, table.projectId, table.participantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }),
    check(
      'chat_company_window_ordered',
      sql`${table.fromSeq} > 0 and (${table.toSeq} is null or ${table.toSeq} >= ${table.fromSeq})`,
    ),
    check(
      'chat_company_window_closed',
      sql`(${table.toSeq} is null) = (${table.toAt} is null) and (${table.toSeq} is null) = (${table.toChainNo} is null)`,
    ),
    tenantProjectScope(table),
    definerRead('chat_company_window_pm_chat_read', table),
    definerWrite('chat_company_window_pm_chat_insert', table, 'insert'),
    definerWrite('chat_company_window_pm_chat_update', table, 'update'),
    ...membershipPolicies(
      // Every member reads them: who is told of a message is decided from the sender's seat.
      sql`chat_is_member(${table.conversationId})`,
      sql`false and chat_is_member(${table.conversationId})`,
    ),
  ],
).enableRLS();
