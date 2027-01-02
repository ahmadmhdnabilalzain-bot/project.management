/** Writes one sealed entry of a conversation: a new message, a new text or its removal. */
import { eq } from 'drizzle-orm';
import { chatConversations } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ChatMacKey } from './chat.keys.js';
import { insertRevision } from './chat.message.repository.js';
import type { ConversationRow } from './chat.repository.js';
import { bodyMac, chainMac } from './chat.seals.js';

export interface NewEntry {
  readonly messageId: string;
  readonly revNo: number;
  readonly senderUserId: string;
  readonly body: string | null;
  readonly at: Date;
}

export interface SealedEntry {
  readonly chainNo: number;
  readonly changeNo: number;
  readonly bodyMac: string;
  readonly chainMac: string;
}

/** The seals and numbers of the next entry. `conversation` must be locked. */
export function sealEntry(
  conversation: Pick<ConversationRow, 'nextChainNo' | 'nextChangeNo' | 'chainHead'>,
  { key }: ChatMacKey,
  entry: NewEntry,
): SealedEntry {
  const chainNo = conversation.nextChainNo;
  const sealedBody = bodyMac(key, entry.messageId, entry.revNo, entry.body);
  return {
    chainNo,
    changeNo: conversation.nextChangeNo,
    bodyMac: sealedBody,
    chainMac: chainMac(key, conversation.chainHead, {
      chainNo,
      messageId: entry.messageId,
      revNo: entry.revNo,
      senderUserId: entry.senderUserId,
      createdAt: entry.at,
      bodyMac: sealedBody,
    }),
  };
}

/** Stores the entry and moves the conversation's counters past it. */
export async function appendEntry(
  tx: TenantTransaction,
  conversation: ConversationRow,
  entry: NewEntry,
  sealed: SealedEntry,
  /** Set for a new message, which also takes the next place in the conversation. */
  newSeq?: number,
): Promise<void> {
  const { tenantId, projectId, id } = conversation;
  await insertRevision(tx, {
    tenantId,
    projectId,
    conversationId: id,
    messageId: entry.messageId,
    revNo: entry.revNo,
    body: entry.body,
    chainNo: sealed.chainNo,
    chainMac: sealed.chainMac,
    bodyMac: sealed.bodyMac,
    createdAt: entry.at,
  });
  await tx
    .update(chatConversations)
    .set({
      nextChainNo: sealed.chainNo + 1,
      nextChangeNo: sealed.changeNo + 1,
      chainHead: sealed.chainMac,
      updatedAt: entry.at,
      ...(newSeq === undefined ? {} : { nextSeq: newSeq + 1, lastMessageAt: entry.at }),
    })
    .where(eq(chatConversations.id, id));
}
