/**
 * The rows of one record's thread. A shared and an internal thread live in tables of one shape,
 * and row security keeps the internal ones to their company.
 */
import { randomUUID } from 'node:crypto';
import type { ChatThreadScope } from '@pm/contracts';
import { and, asc, desc, eq, gt, lt, sql, type SQL } from 'drizzle-orm';
import {
  internalThreadTables,
  organisations,
  participants,
  sharedThreadTables,
  users,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Selection } from './chat.message.repository.js';
import type { ChatViewer } from './chat.model.js';

export type ThreadTables = typeof internalThreadTables;

/**
 * The shared tables are the internal ones without the owner column, which drizzle leaves out of a
 * write; nothing here reads it. So one set of queries serves both.
 */
const shared = sharedThreadTables as unknown as ThreadTables;

export const tablesOf = (scope: ChatThreadScope): ThreadTables =>
  scope === 'shared' ? shared : internalThreadTables;

export type ThreadRow = ThreadTables['threads']['$inferSelect'];

export interface ThreadOfRecord {
  readonly tables: ThreadTables;
  readonly recordType: string;
  readonly recordId: string;
}

const ofRecord = ({ tables, recordType, recordId }: ThreadOfRecord): SQL | undefined =>
  and(eq(tables.threads.recordType, recordType), eq(tables.threads.recordId, recordId));

export async function findThread(
  tx: TenantTransaction,
  of: ThreadOfRecord,
): Promise<ThreadRow | undefined> {
  const [row] = await tx.select().from(of.tables.threads).where(ofRecord(of));
  return row;
}

/** The record's thread, made on first use, and locked for the rest of the transaction. */
export async function lockThread(
  tx: TenantTransaction,
  viewer: ChatViewer,
  of: ThreadOfRecord,
): Promise<{ thread: ThreadRow; created: boolean }> {
  const inserted = await tx
    .insert(of.tables.threads)
    .values({
      tenantId: viewer.tenantId,
      projectId: viewer.projectId,
      id: randomUUID(),
      recordType: of.recordType,
      recordId: of.recordId,
      // A shared thread has no such column, and drizzle leaves the value out.
      ownerOrgId: viewer.principal.orgId,
      createdBy: viewer.userId,
    })
    .onConflictDoNothing()
    .returning({ id: of.tables.threads.id });
  const [thread] = await tx.select().from(of.tables.threads).where(ofRecord(of)).for('update');
  if (thread === undefined) throw new Error('A thread just made or found is not there.');
  return { thread, created: inserted.length > 0 };
}

export interface ThreadEntry {
  readonly messageId: string;
  readonly clientMsgId: string;
  readonly body: string;
  readonly at: Date;
  readonly clientCreatedAt: Date | null;
  readonly chainNo: number;
  readonly changeNo: number;
  readonly bodyMac: string;
  readonly chainMac: string;
  readonly macKeyId: string;
}

/** Stores the message with its text and moves the locked thread's counters past it. */
export async function appendToThread(
  tx: TenantTransaction,
  viewer: ChatViewer,
  tables: ThreadTables,
  thread: ThreadRow,
  entry: ThreadEntry,
): Promise<void> {
  const row = {
    tenantId: viewer.tenantId,
    projectId: viewer.projectId,
    threadId: thread.id,
    ownerOrgId: viewer.principal.orgId,
    chainNo: entry.chainNo,
    chainMac: entry.chainMac,
    bodyMac: entry.bodyMac,
    createdAt: entry.at,
  };
  await tx.insert(tables.messages).values({
    ...row,
    id: entry.messageId,
    seq: thread.nextSeq,
    changeNo: entry.changeNo,
    senderUserId: viewer.userId,
    senderParticipantId: viewer.participantId,
    clientMsgId: entry.clientMsgId,
    clientCreatedAt: entry.clientCreatedAt,
    macKeyId: entry.macKeyId,
  });
  await tx
    .insert(tables.revisions)
    .values({ ...row, messageId: entry.messageId, revNo: 0, body: entry.body });
  await tx
    .update(tables.threads)
    .set({
      nextSeq: thread.nextSeq + 1,
      nextChainNo: entry.chainNo + 1,
      nextChangeNo: entry.changeNo + 1,
      chainHead: entry.chainMac,
      lastMessageAt: entry.at,
    })
    .where(eq(tables.threads.id, thread.id));
}

function views(tx: TenantTransaction, { messages, revisions }: ThreadTables) {
  return tx
    .select({
      message: messages,
      body: revisions.body,
      senderName: users.displayName,
      organisationName: organisations.legalNameEn,
      organisationNameAr: organisations.legalNameAr,
    })
    .from(messages)
    .innerJoin(revisions, and(eq(revisions.messageId, messages.id), eq(revisions.revNo, 0)))
    .innerJoin(users, eq(users.id, messages.senderUserId))
    .innerJoin(participants, eq(participants.id, messages.senderParticipantId))
    .innerJoin(organisations, eq(organisations.id, participants.organisationId));
}

export type ThreadMessageRow = Awaited<ReturnType<typeof views>>[number];

/** The latest page or an older one by `seq`, or what changed since a change number. */
export async function selectThreadMessages(
  tx: TenantTransaction,
  tables: ThreadTables,
  threadId: string,
  selection: Selection,
  limit: number,
): Promise<{ rows: ThreadMessageRow[]; more: boolean }> {
  const { messages } = tables;
  const sync = 'changedAfter' in selection;
  const filters: SQL[] = [eq(messages.threadId, threadId)];
  if (sync) filters.push(gt(messages.changeNo, selection.changedAfter));
  else if (selection.before !== undefined) filters.push(lt(messages.seq, selection.before));
  const found = await views(tx, tables)
    .where(and(...filters))
    .orderBy(sync ? asc(messages.changeNo) : desc(messages.seq))
    .limit(limit + 1);
  const rows = found.slice(0, limit);
  if (!sync) rows.reverse();
  return { rows, more: found.length > limit };
}

export async function findThreadMessage(
  tx: TenantTransaction,
  tables: ThreadTables,
  threadId: string,
  messageId: string,
): Promise<ThreadMessageRow | undefined> {
  const [row] = await views(tx, tables).where(
    and(eq(tables.messages.threadId, threadId), eq(tables.messages.id, messageId)),
  );
  return row;
}

export async function lastReadOf(
  tx: TenantTransaction,
  viewer: ChatViewer,
  { reads }: ThreadTables,
  threadId: string,
): Promise<number> {
  const [row] = await tx
    .select({ lastReadSeq: reads.lastReadSeq })
    .from(reads)
    .where(and(eq(reads.threadId, threadId), eq(reads.userId, viewer.userId)));
  return row?.lastReadSeq ?? 0;
}

/** Moves the reader's mark forward, never back. */
export async function markThreadRead(
  tx: TenantTransaction,
  viewer: ChatViewer,
  { reads }: ThreadTables,
  threadId: string,
  lastReadSeq: number,
): Promise<void> {
  await tx
    .insert(reads)
    .values({
      tenantId: viewer.tenantId,
      projectId: viewer.projectId,
      threadId,
      userId: viewer.userId,
      ownerOrgId: viewer.principal.orgId,
      lastReadSeq,
    })
    .onConflictDoUpdate({
      target: [reads.tenantId, reads.threadId, reads.userId],
      set: { lastReadSeq: sql`greatest(${reads.lastReadSeq}, ${lastReadSeq})` },
    });
}
