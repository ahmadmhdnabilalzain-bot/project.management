/** Messages and their revisions. Members only, by row security. */
import { and, asc, desc, eq, gt, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { chatMessageRevisions, chatMessages, users } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export type MessageRow = typeof chatMessages.$inferSelect;

export interface MessageView extends MessageRow {
  /** The current text; `null` once removed. */
  readonly body: string | null;
  readonly senderName: string;
}

export type Selection = { readonly changedAfter: number } | { readonly before: number | undefined };

function views(tx: TenantTransaction) {
  return tx
    .select({
      message: chatMessages,
      body: chatMessageRevisions.body,
      senderName: users.displayName,
    })
    .from(chatMessages)
    .innerJoin(
      chatMessageRevisions,
      and(
        eq(chatMessageRevisions.messageId, chatMessages.id),
        // The latest text the reader may see: row security keeps back what was written while
        // their company was away (ADR-0020 D4).
        eq(
          chatMessageRevisions.revNo,
          sql`(select max(seen.rev_no) from chat_message_revision seen
            where seen.tenant_id = ${chatMessages.tenantId} and seen.message_id = ${chatMessages.id})`,
        ),
      ),
    )
    .innerJoin(users, eq(users.id, chatMessages.senderUserId));
}

type ViewRow = Awaited<ReturnType<typeof views>>[number];
const toView = ({ message, ...rest }: ViewRow): MessageView => ({ ...message, ...rest });

/** The latest page or an older one by `seq`, or what changed since a change number. */
export async function selectMessages(
  tx: TenantTransaction,
  conversationId: string,
  selection: Selection,
  limit: number,
): Promise<{ rows: MessageView[]; more: boolean }> {
  const sync = 'changedAfter' in selection;
  const filters: SQL[] = [eq(chatMessages.conversationId, conversationId)];
  if (sync) filters.push(gt(chatMessages.changeNo, selection.changedAfter));
  else if (selection.before !== undefined) filters.push(lt(chatMessages.seq, selection.before));
  const found = await views(tx)
    .where(and(...filters))
    .orderBy(sync ? asc(chatMessages.changeNo) : desc(chatMessages.seq))
    .limit(limit + 1);
  const rows = found.slice(0, limit).map(toView);
  if (!sync) rows.reverse();
  return { rows, more: found.length > limit };
}

export async function findMessage(
  tx: TenantTransaction,
  messageId: string,
): Promise<MessageView | undefined> {
  const [row] = await views(tx).where(inArray(chatMessages.id, [messageId]));
  return row === undefined ? undefined : toView(row);
}

export async function insertMessage(
  tx: TenantTransaction,
  message: typeof chatMessages.$inferInsert,
): Promise<void> {
  await tx.insert(chatMessages).values(message);
}

export async function insertRevision(
  tx: TenantTransaction,
  revision: typeof chatMessageRevisions.$inferInsert,
): Promise<void> {
  await tx.insert(chatMessageRevisions).values(revision);
}

export type MessageChange = Pick<
  MessageRow,
  'currentRev' | 'editedAt' | 'deletedAt' | 'deletedBy' | 'changeNo' | 'stateMac' | 'rowVersion'
>;

export async function updateMessage(
  tx: TenantTransaction,
  messageId: string,
  change: MessageChange,
): Promise<void> {
  await tx.update(chatMessages).set(change).where(eq(chatMessages.id, messageId));
}
