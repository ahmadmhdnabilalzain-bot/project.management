/**
 * Messages, their sealed revisions, the tenant's message key and the send limits (ADR-0020 D2,
 * D10, slice M21-2a). Messages and revisions are class MBR; the other two are the tenant's.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  customType,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn, tenantPolicy } from './common.js';
import { currentParticipantId, currentUserId } from './current-scope.js';
import { chatConversations } from './chat.js';
import {
  auditorRead,
  definerRead,
  historyWindow,
  membershipPolicies,
  tenantProjectScope,
} from './chat-policies.js';
import { users } from './users.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** The tenant's key for message seals, kept wrapped by the key port. */
export const chatMacKeys = pgTable(
  'chat_mac_key',
  {
    tenantId: tenantIdColumn(),
    id: uuid('id').notNull(),
    wrappingKeyId: text('wrapping_key_id').notNull(),
    wrappedKey: bytea('wrapped_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.id], name: 'chat_mac_key_pk' }),
    /** One key for a tenant until rotation exists. */
    unique('chat_mac_key_one_per_tenant').on(t.tenantId),
    tenantPolicy(t),
  ],
).enableRLS();

/** Fixed windows behind the send limits (ADR-0020 D10): one row for each thing counted. */
export const chatRateWindows = pgTable(
  'chat_rate_window',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    bucket: text('bucket').notNull(),
    windowStart: bigint('window_start', { mode: 'number' }).notNull(),
    hits: integer('hits').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.projectId, t.bucket], name: 'chat_rate_window_pk' }),
    tenantProjectScope(t),
  ],
).enableRLS();

const macColumns = () => ({
  chainNo: bigint('chain_no', { mode: 'number' }).notNull(),
  chainMac: text('chain_mac').notNull(),
  bodyMac: text('body_mac').notNull(),
});

/** One message. Its text lives in the revisions; only the columns of edit and delete change. */
export const chatMessages = pgTable(
  'chat_message',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    ...macColumns(),
    senderUserId: uuid('sender_user_id').notNull(),
    senderParticipantId: uuid('sender_participant_id').notNull(),
    clientMsgId: uuid('client_msg_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull(),
    clientCreatedAt: timestamp('client_created_at', { withTimezone: true, precision: 3 }),
    currentRev: integer('current_rev').notNull().default(0),
    editedAt: timestamp('edited_at', { withTimezone: true, precision: 3 }),
    deletedAt: timestamp('deleted_at', { withTimezone: true, precision: 3 }),
    deletedBy: uuid('deleted_by'),
    /** Where this message stands among the conversation's changes, for synchronisation. */
    changeNo: bigint('change_no', { mode: 'number' }).notNull(),
    stateMac: text('state_mac').notNull(),
    macKeyId: uuid('mac_key_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (t) => [
    unique('chat_message_scope_uq').on(t.tenantId, t.projectId, t.conversationId, t.id),
    unique('chat_message_seq_uq').on(t.tenantId, t.conversationId, t.seq),
    index('chat_message_change_idx').on(t.tenantId, t.conversationId, t.changeNo),
    foreignKey({
      columns: [t.tenantId, t.projectId, t.conversationId],
      foreignColumns: [
        chatConversations.tenantId,
        chatConversations.projectId,
        chatConversations.id,
      ],
      name: 'chat_message_conversation_fk',
    }),
    foreignKey({
      columns: [t.tenantId, t.senderUserId],
      foreignColumns: [users.tenantId, users.id],
      name: 'chat_message_sender_fk',
    }),
    foreignKey({
      columns: [t.tenantId, t.macKeyId],
      foreignColumns: [chatMacKeys.tenantId, chatMacKeys.id],
      name: 'chat_message_key_fk',
    }),
    tenantProjectScope(t),
    definerRead('chat_message_pm_chat_read', t),
    auditorRead(t),
    historyWindow(sql`chat_seq_shown(${t.conversationId}, ${t.seq})`),
    ...membershipPolicies(
      sql`chat_is_member(${t.conversationId})`,
      sql`chat_is_member(${t.conversationId}) and ${t.senderUserId} = ${currentUserId} and ${t.senderParticipantId} = ${currentParticipantId}`,
    ),
  ],
).enableRLS();

/** Every text a message has had, sealed into the conversation's chain. Append only. */
export const chatMessageRevisions = pgTable(
  'chat_message_revision',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    messageId: uuid('message_id').notNull(),
    revNo: integer('rev_no').notNull(),
    body: text('body'),
    ...macColumns(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull(),
    /** The database's own clock, set by a trigger: compared with when members left. */
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      columns: [t.tenantId, t.messageId, t.revNo],
      name: 'chat_message_revision_pk',
    }),
    unique('chat_message_revision_chain_uq').on(t.tenantId, t.conversationId, t.chainNo),
    foreignKey({
      columns: [t.tenantId, t.projectId, t.conversationId, t.messageId],
      foreignColumns: [
        chatMessages.tenantId,
        chatMessages.projectId,
        chatMessages.conversationId,
        chatMessages.id,
      ],
      name: 'chat_message_revision_message_fk',
    }),
    tenantProjectScope(t),
    definerRead('chat_message_revision_pm_chat_read', t),
    auditorRead(t),
    historyWindow(
      sql`chat_chain_shown(${t.conversationId}, ${t.chainNo}) and exists (select 1 from ${chatMessages} where ${chatMessages.tenantId} = ${t.tenantId} and ${chatMessages.id} = ${t.messageId})`,
    ),
    ...membershipPolicies(
      sql`chat_is_member(${t.conversationId})`,
      sql`chat_is_member(${t.conversationId})`,
    ),
  ],
).enableRLS();
