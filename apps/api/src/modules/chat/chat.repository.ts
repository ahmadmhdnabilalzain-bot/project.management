/** Conversations and memberships. Row security shows the caller their own only. */
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { chatConversations, chatMembers } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ChatViewer } from './chat.model.js';

export type ConversationRow = typeof chatConversations.$inferSelect;

export interface MyConversation {
  readonly conversation: ConversationRow;
  readonly lastReadSeq: number;
}

/** A person in one company: who a direct message belongs to, so a move opens a new one. */
export interface Seat {
  readonly userId: string;
  readonly participantId: string;
}

/** The two seats in a stable order; the database holds the same shape. */
export const dmKeyOf = (a: Seat, b: Seat): string =>
  [a, b]
    .map(({ userId, participantId }) => `${userId}:${participantId}`)
    .sort()
    .join('|');

const mine = (viewer: ChatViewer) =>
  and(
    eq(chatMembers.conversationId, chatConversations.id),
    eq(chatMembers.userId, viewer.userId),
    isNull(chatMembers.leftAt),
  );

function myConversations(tx: TenantTransaction, viewer: ChatViewer) {
  return tx
    .select({ conversation: chatConversations, lastReadSeq: chatMembers.lastReadSeq })
    .from(chatConversations)
    .innerJoin(chatMembers, mine(viewer));
}

/** The newest first. A project has few conversations per person, so there are no pages yet. */
export function listMine(tx: TenantTransaction, viewer: ChatViewer): Promise<MyConversation[]> {
  return myConversations(tx, viewer).orderBy(
    sql`coalesce(${chatConversations.lastMessageAt}, ${chatConversations.createdAt}) desc`,
    chatConversations.id,
  );
}

export async function findMine(
  tx: TenantTransaction,
  viewer: ChatViewer,
  conversationId: string,
): Promise<MyConversation | undefined> {
  const [row] = await myConversations(tx, viewer).where(eq(chatConversations.id, conversationId));
  return row;
}

export async function findMyDirectMessage(
  tx: TenantTransaction,
  viewer: ChatViewer,
  other: Seat,
): Promise<MyConversation | undefined> {
  const [row] = await myConversations(tx, viewer).where(
    eq(chatConversations.dmKey, dmKeyOf(viewer, other)),
  );
  return row;
}

/** Takes the conversation's row until the transaction ends: its counters are gapless. */
export async function lockConversation(
  tx: TenantTransaction,
  conversationId: string,
): Promise<ConversationRow | undefined> {
  const [row] = await tx
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.id, conversationId))
    .for('no key update');
  return row;
}

export function otherMembers(
  tx: TenantTransaction,
  viewer: ChatViewer,
  conversationId: string,
): Promise<{ userId: string; participantId: string }[]> {
  return tx
    .select({ userId: chatMembers.userId, participantId: chatMembers.participantId })
    .from(chatMembers)
    .where(
      and(eq(chatMembers.conversationId, conversationId), ne(chatMembers.userId, viewer.userId)),
    );
}

/** The founder's row goes in first, in its own statement, and admits the other person. */
export async function insertDirectMessage(
  tx: TenantTransaction,
  viewer: ChatViewer,
  other: Seat,
): Promise<string> {
  const id = randomUUID();
  const { tenantId, projectId, userId, participantId } = viewer;
  await tx.insert(chatConversations).values({
    id,
    tenantId,
    projectId,
    kind: 'dm',
    dmKey: dmKeyOf(viewer, other),
    createdBy: userId,
    createdByParticipantId: participantId,
  });
  const member = { tenantId, projectId, conversationId: id, addedBy: userId };
  await tx.insert(chatMembers).values({ ...member, userId, participantId });
  await tx
    .insert(chatMembers)
    .values({ ...member, userId: other.userId, participantId: other.participantId });
  return id;
}

/** Only ever forward: a late answer from another device takes nothing back. */
export async function markRead(
  tx: TenantTransaction,
  viewer: ChatViewer,
  conversationId: string,
  seq: number,
): Promise<void> {
  await tx
    .update(chatMembers)
    .set({ lastReadSeq: sql`greatest(${chatMembers.lastReadSeq}, ${seq})` })
    .where(
      and(eq(chatMembers.conversationId, conversationId), eq(chatMembers.userId, viewer.userId)),
    );
}
