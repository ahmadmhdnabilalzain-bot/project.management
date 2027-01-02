/**
 * Threads attached to a record (ADR-0020 D2, D3a, slice M21-3b). A record thread is not a
 * membership room: its rows carry the record's own class predicate, and one definition generates
 * the four tables of each class. `wsh` holds the shared thread of a workspace record; `prv` holds
 * the internal thread one company keeps on a record, which no other company reads.
 *
 * Read state is private to its person, and a row is written only for a thread its person can see:
 * the subquery of the check runs under their own row security.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn } from './common.js';
import { currentPartyOrgId, currentParticipantId, currentUserId } from './current-scope.js';
import { auditorRead, pmApp, tenantProjectScope } from './chat-policies.js';
import { chatMacKeys } from './chat-messages.js';
import { users } from './users.js';

export type ThreadClass = 'wsh' | 'prv';

const MILLISECONDS = 3;
const instant = (name: string) => timestamp(name, { withTimezone: true, precision: MILLISECONDS });
const counter = (name: string) => bigint(name, { mode: 'number' }).notNull().default(1);

const macColumns = () => ({
  chainNo: bigint('chain_no', { mode: 'number' }).notNull(),
  chainMac: text('chain_mac').notNull(),
  bodyMac: text('body_mac').notNull(),
});

/**
 * The company an internal thread belongs to; every row of that class carries it. The shared class
 * has no such column, yet takes the same type: one repository then serves both, and drizzle leaves
 * out a value for a column a table does not have.
 */
const ownerColumns = (threadClass: ThreadClass) => {
  const column = { ownerOrgId: uuid('owner_org_id').notNull() };
  return threadClass === 'prv' ? column : ({} as typeof column);
};

/**
 * The columns that name a thread in a key. The owner is one of them for an internal thread, so a
 * row of one company can never belong to another company's thread: a key is checked without row
 * security.
 */
const threadKey = (
  threadClass: ThreadClass,
  t: { tenantId: AnyPgColumn; projectId: AnyPgColumn; ownerOrgId: AnyPgColumn },
  id: AnyPgColumn,
): [AnyPgColumn, ...AnyPgColumn[]] =>
  threadClass === 'prv'
    ? [t.tenantId, t.projectId, t.ownerOrgId, id]
    : [t.tenantId, t.projectId, id];

/** Narrows an internal table to the company that owns the row, on every command. */
const ownCompany = (ownerOrgId: AnyPgColumn) =>
  pgPolicy('prv_owner_org', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: sql`${ownerOrgId} = ${currentPartyOrgId}`,
    withCheck: sql`${ownerOrgId} = ${currentPartyOrgId}`,
  });

const onlyOwner = (threadClass: ThreadClass, table: { ownerOrgId?: AnyPgColumn }) =>
  threadClass === 'prv' && table.ownerOrgId !== undefined ? [ownCompany(table.ownerOrgId)] : [];

function threadsTable<C extends ThreadClass>(threadClass: C) {
  const name = `chat_thread_${threadClass}` as const;
  return pgTable(
    name,
    {
      tenantId: tenantIdColumn(),
      projectId: uuid('project_id').notNull(),
      id: uuid('id').notNull(),
      recordType: text('record_type').notNull(),
      recordId: uuid('record_id').notNull(),
      ...ownerColumns(threadClass),
      nextSeq: counter('next_seq'),
      nextChainNo: counter('next_chain_no'),
      nextChangeNo: counter('next_change_no'),
      chainHead: text('chain_head'),
      lastMessageAt: instant('last_message_at'),
      createdBy: uuid('created_by').notNull(),
      createdAt: instant('created_at').notNull().defaultNow(),
    },
    (t) => [
      primaryKey({ columns: [t.tenantId, t.id], name: `${name}_pk` }),
      unique(`${name}_scope_uq`).on(...threadKey(threadClass, t, t.id)),
      /** One thread for a record, or one for each company on a record. */
      unique(`${name}_record_uq`).on(
        t.tenantId,
        t.projectId,
        t.recordType,
        t.recordId,
        ...(threadClass === 'prv' ? [t.ownerOrgId] : []),
      ),
      foreignKey({
        columns: [t.tenantId, t.createdBy],
        foreignColumns: [users.tenantId, users.id],
        name: `${name}_creator_fk`,
      }),
      tenantProjectScope(t),
      auditorRead(t),
      ...onlyOwner(threadClass, t),
      pgPolicy('own_opening', {
        as: 'restrictive',
        for: 'insert',
        to: pmApp,
        withCheck: sql`${t.createdBy} = ${currentUserId}`,
      }),
    ],
  ).enableRLS();
}

type Threads<C extends ThreadClass> = ReturnType<typeof threadsTable<C>>;

/** Only the caller writes in their own name. */
const ownWriting = (sender: AnyPgColumn, participant: AnyPgColumn): SQL =>
  sql`${sender} = ${currentUserId} and ${participant} = ${currentParticipantId}`;

function messagesTable<C extends ThreadClass>(threadClass: C, threads: Threads<C>) {
  const name = `chat_thread_message_${threadClass}` as const;
  return pgTable(
    name,
    {
      tenantId: tenantIdColumn(),
      projectId: uuid('project_id').notNull(),
      threadId: uuid('thread_id').notNull(),
      id: uuid('id').notNull(),
      ...ownerColumns(threadClass),
      seq: bigint('seq', { mode: 'number' }).notNull(),
      changeNo: bigint('change_no', { mode: 'number' }).notNull(),
      ...macColumns(),
      senderUserId: uuid('sender_user_id').notNull(),
      senderParticipantId: uuid('sender_participant_id').notNull(),
      clientMsgId: uuid('client_msg_id').notNull(),
      createdAt: instant('created_at').notNull(),
      clientCreatedAt: instant('client_created_at'),
      macKeyId: uuid('mac_key_id').notNull(),
    },
    (t) => [
      primaryKey({ columns: [t.tenantId, t.id], name: `${name}_pk` }),
      unique(`${name}_scope_uq`).on(...threadKey(threadClass, t, t.threadId), t.id),
      unique(`${name}_seq_uq`).on(t.tenantId, t.threadId, t.seq),
      index(`${name}_change_idx`).on(t.tenantId, t.threadId, t.changeNo),
      foreignKey({
        columns: threadKey(threadClass, t, t.threadId),
        foreignColumns: threadKey(threadClass, threads, threads.id),
        name: `${name}_thread_fk`,
      }),
      foreignKey({
        columns: [t.tenantId, t.senderUserId],
        foreignColumns: [users.tenantId, users.id],
        name: `${name}_sender_fk`,
      }),
      foreignKey({
        columns: [t.tenantId, t.macKeyId],
        foreignColumns: [chatMacKeys.tenantId, chatMacKeys.id],
        name: `${name}_key_fk`,
      }),
      tenantProjectScope(t),
      auditorRead(t),
      ...onlyOwner(threadClass, t),
      pgPolicy('own_writing', {
        as: 'restrictive',
        for: 'insert',
        to: pmApp,
        withCheck: ownWriting(t.senderUserId, t.senderParticipantId),
      }),
    ],
  ).enableRLS();
}

type Messages<C extends ThreadClass> = ReturnType<typeof messagesTable<C>>;

/** The text, apart from its message so that a later edit keeps the earlier ones. Append only. */
function revisionsTable<C extends ThreadClass>(threadClass: C, messages: Messages<C>) {
  const name = `chat_thread_message_revision_${threadClass}` as const;
  return pgTable(
    name,
    {
      tenantId: tenantIdColumn(),
      projectId: uuid('project_id').notNull(),
      threadId: uuid('thread_id').notNull(),
      messageId: uuid('message_id').notNull(),
      revNo: integer('rev_no').notNull(),
      ...ownerColumns(threadClass),
      body: text('body'),
      ...macColumns(),
      createdAt: instant('created_at').notNull(),
    },
    (t) => [
      primaryKey({ columns: [t.tenantId, t.messageId, t.revNo], name: `${name}_pk` }),
      unique(`${name}_chain_uq`).on(t.tenantId, t.threadId, t.chainNo),
      foreignKey({
        columns: [...threadKey(threadClass, t, t.threadId), t.messageId],
        foreignColumns: [...threadKey(threadClass, messages, messages.threadId), messages.id],
        name: `${name}_message_fk`,
      }),
      tenantProjectScope(t),
      auditorRead(t),
      ...onlyOwner(threadClass, t),
      /** Only the sender, and only the text the message was sent with: nothing edits one yet. */
      pgPolicy('own_text', {
        as: 'restrictive',
        for: 'insert',
        to: pmApp,
        withCheck: sql`${t.revNo} = 0 and exists (select 1 from ${messages} where ${messages.tenantId} = ${t.tenantId} and ${messages.id} = ${t.messageId} and ${ownWriting(messages.senderUserId, messages.senderParticipantId)})`,
      }),
    ],
  ).enableRLS();
}

/** How far each person has read. Holds ids and a number, never a word. */
function readsTable<C extends ThreadClass>(threadClass: C, threads: Threads<C>) {
  const name = `chat_thread_read_${threadClass}` as const;
  return pgTable(
    name,
    {
      tenantId: tenantIdColumn(),
      projectId: uuid('project_id').notNull(),
      threadId: uuid('thread_id').notNull(),
      userId: uuid('user_id').notNull(),
      ...ownerColumns(threadClass),
      lastReadSeq: bigint('last_read_seq', { mode: 'number' }).notNull(),
    },
    (t) => {
      const own = sql`${t.userId} = ${currentUserId}`;
      const ofASeenThread = sql`${own} and exists (select 1 from ${threads} where ${threads.tenantId} = ${t.tenantId} and ${threads.id} = ${t.threadId})`;
      return [
        primaryKey({ columns: [t.tenantId, t.threadId, t.userId], name: `${name}_pk` }),
        foreignKey({
          columns: threadKey(threadClass, t, t.threadId),
          foreignColumns: threadKey(threadClass, threads, threads.id),
          name: `${name}_thread_fk`,
        }),
        tenantProjectScope(t),
        ...onlyOwner(threadClass, t),
        pgPolicy('own_read_state', {
          as: 'restrictive',
          for: 'all',
          to: pmApp,
          using: own,
          withCheck: ofASeenThread,
        }),
      ];
    },
  ).enableRLS();
}

function threadTables<C extends ThreadClass>(threadClass: C) {
  const threads = threadsTable(threadClass);
  const messages = messagesTable(threadClass, threads);
  return {
    threads,
    messages,
    revisions: revisionsTable(threadClass, messages),
    reads: readsTable(threadClass, threads),
  };
}

export const sharedThreadTables = threadTables('wsh');
export const internalThreadTables = threadTables('prv');

export const chatThreadsWsh = sharedThreadTables.threads;
export const chatThreadMessagesWsh = sharedThreadTables.messages;
export const chatThreadRevisionsWsh = sharedThreadTables.revisions;
export const chatThreadReadsWsh = sharedThreadTables.reads;
export const chatThreadsPrv = internalThreadTables.threads;
export const chatThreadMessagesPrv = internalThreadTables.messages;
export const chatThreadRevisionsPrv = internalThreadTables.revisions;
export const chatThreadReadsPrv = internalThreadTables.reads;
