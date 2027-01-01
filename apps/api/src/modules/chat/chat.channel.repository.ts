/** A channel's rows. Row security shows them to members; the triggers say who may write which. */
import { randomUUID } from 'node:crypto';
import type { ChatMember } from '@pm/contracts';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { chatConversations, chatMembers } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ChatViewer } from './chat.model.js';
import type { Seat } from './chat.repository.js';

export type Role = ChatMember['role'];

export interface MemberRow extends Seat {
  readonly role: Role;
  readonly left: boolean;
}

const memberColumns = {
  userId: chatMembers.userId,
  participantId: chatMembers.participantId,
  role: chatMembers.role,
  leftAt: chatMembers.leftAt,
};

const toRow = ({ leftAt, role, ...seat }: Seat & { role: string; leftAt: Date | null }) => ({
  ...seat,
  role: role as Role,
  left: leftAt !== null,
});

const ofMember = (conversationId: string, userId: string) =>
  and(eq(chatMembers.conversationId, conversationId), eq(chatMembers.userId, userId));

/** False when a contractor is held silent: every consultant left a channel the client is in. */
export async function takesMyWriting(
  tx: TenantTransaction,
  conversationId: string,
): Promise<boolean> {
  const { rows } = await tx.execute<{ takes: boolean }>(
    sql`select chat_channel_takes_writing(${conversationId}::uuid) as takes`,
  );
  return rows[0]?.takes === true;
}

/** The founder's row goes in first, in its own statement: it admits the others. */
export async function insertChannel(
  tx: TenantTransaction,
  viewer: ChatViewer,
  title: string,
): Promise<string> {
  const id = randomUUID();
  const { tenantId, projectId, userId, participantId } = viewer;
  await tx.insert(chatConversations).values({
    id,
    tenantId,
    projectId,
    kind: 'channel',
    title,
    createdBy: userId,
    createdByParticipantId: participantId,
  });
  await insertMember(tx, viewer, id, viewer, 'admin');
  return id;
}

export async function insertMember(
  tx: TenantTransaction,
  viewer: ChatViewer,
  conversationId: string,
  member: Seat,
  role: Role,
): Promise<void> {
  const { tenantId, projectId, userId: addedBy } = viewer;
  await tx.insert(chatMembers).values({
    tenantId,
    projectId,
    conversationId,
    userId: member.userId,
    participantId: member.participantId,
    role,
    addedBy,
  });
}

export async function findMember(
  tx: TenantTransaction,
  conversationId: string,
  userId: string,
): Promise<MemberRow | undefined> {
  const [row] = await tx
    .select(memberColumns)
    .from(chatMembers)
    .where(ofMember(conversationId, userId));
  return row === undefined ? undefined : toRow(row);
}

export async function presentMembers(
  tx: TenantTransaction,
  conversationId: string,
): Promise<MemberRow[]> {
  const rows = await tx
    .select(memberColumns)
    .from(chatMembers)
    .where(and(eq(chatMembers.conversationId, conversationId), isNull(chatMembers.leftAt)));
  return rows.map(toRow);
}

export async function setRole(
  tx: TenantTransaction,
  conversationId: string,
  userId: string,
  role: Role,
): Promise<void> {
  await tx.update(chatMembers).set({ role }).where(ofMember(conversationId, userId));
}

export async function markLeft(
  tx: TenantTransaction,
  conversationId: string,
  userId: string,
  at: Date,
): Promise<void> {
  await tx.update(chatMembers).set({ leftAt: at }).where(ofMember(conversationId, userId));
}

/** Back in the channel: the database makes them an ordinary member. */
export async function markReturned(
  tx: TenantTransaction,
  conversationId: string,
  userId: string,
): Promise<void> {
  await tx.update(chatMembers).set({ leftAt: null }).where(ofMember(conversationId, userId));
}
