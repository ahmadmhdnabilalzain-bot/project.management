/**
 * Data access for conversations. Every method runs in a transaction bound to the asker's tenant,
 * project, company and participant, so row security answers with their own rows and nobody else's.
 */
import { and, asc, desc, eq, lt, ne, sql } from 'drizzle-orm';
import {
  assistantConversations,
  assistantTurns,
  REFUSED_TURN,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type ConversationRow = typeof assistantConversations.$inferSelect;
export type TurnRow = typeof assistantTurns.$inferSelect;
export type NewTurn = typeof assistantTurns.$inferInsert;
export type NewConversation = typeof assistantConversations.$inferInsert;
export type TurnEnd = Pick<
  TurnRow,
  | 'status'
  | 'unavailableReason'
  | 'answer'
  | 'toolCalls'
  | 'inputTokens'
  | 'outputTokens'
  | 'costMicroUsd'
>;

export class ConversationRepository {
  async list(tx: TenantTransaction, limit: number): Promise<ConversationRow[]> {
    return tx
      .select()
      .from(assistantConversations)
      .orderBy(desc(assistantConversations.lastTurnAt), desc(assistantConversations.id))
      .limit(limit);
  }

  async find(tx: TenantTransaction, id: string): Promise<ConversationRow | undefined> {
    const [row] = await tx
      .select()
      .from(assistantConversations)
      .where(eq(assistantConversations.id, id));
    return row;
  }

  async create(tx: TenantTransaction, values: NewConversation): Promise<ConversationRow> {
    const [row] = await tx.insert(assistantConversations).values(values).returning();
    if (!row) throw new Error('Creating a conversation returned no row.');
    return row;
  }

  async rename(
    tx: TenantTransaction,
    id: string,
    title: string,
  ): Promise<ConversationRow | undefined> {
    const [row] = await tx
      .update(assistantConversations)
      .set({ title, rowVersion: sql`${assistantConversations.rowVersion} + 1` })
      .where(eq(assistantConversations.id, id))
      .returning();
    return row;
  }

  async touch(tx: TenantTransaction, id: string, at: Date): Promise<void> {
    await tx
      .update(assistantConversations)
      .set({ lastTurnAt: at })
      .where(eq(assistantConversations.id, id));
  }

  /** With its turns. */
  async remove(tx: TenantTransaction, id: string): Promise<boolean> {
    const rows = await tx
      .delete(assistantConversations)
      .where(eq(assistantConversations.id, id))
      .returning({ id: assistantConversations.id });
    return rows.length > 0;
  }

  async removeAll(tx: TenantTransaction): Promise<number> {
    const rows = await tx
      .delete(assistantConversations)
      .returning({ id: assistantConversations.id });
    return rows.length;
  }

  /** A question that was never asked of the model: not shown, and its key is free again. */
  async refuse(tx: TenantTransaction, id: string): Promise<void> {
    await tx.update(assistantTurns).set({ status: REFUSED_TURN }).where(eq(assistantTurns.id, id));
  }

  async turns(tx: TenantTransaction, conversationId: string): Promise<TurnRow[]> {
    return tx
      .select()
      .from(assistantTurns)
      .where(
        and(
          eq(assistantTurns.conversationId, conversationId),
          ne(assistantTurns.status, REFUSED_TURN),
        ),
      )
      .orderBy(asc(assistantTurns.seq));
  }

  /** The last `limit` answered turns, oldest first. */
  async recentTurns(
    tx: TenantTransaction,
    conversationId: string,
    limit: number,
  ): Promise<TurnRow[]> {
    const rows = await tx
      .select()
      .from(assistantTurns)
      .where(
        and(eq(assistantTurns.conversationId, conversationId), eq(assistantTurns.status, 'done')),
      )
      .orderBy(desc(assistantTurns.seq))
      .limit(limit);
    return rows.reverse();
  }

  async turnByKey(tx: TenantTransaction, requestKey: string): Promise<TurnRow | undefined> {
    const [row] = await tx
      .select()
      .from(assistantTurns)
      .where(
        and(eq(assistantTurns.requestKey, requestKey), ne(assistantTurns.status, REFUSED_TURN)),
      );
    return row;
  }

  /** Turns a crash left `running` would block the person for good. */
  async abandonStale(tx: TenantTransaction, startedBefore: Date): Promise<void> {
    await tx
      .update(assistantTurns)
      .set({ status: 'unavailable', unavailableReason: 'timeout' })
      .where(
        and(eq(assistantTurns.status, 'running'), lt(assistantTurns.createdAt, startedBefore)),
      );
  }

  async nextSeq(tx: TenantTransaction, conversationId: string): Promise<number> {
    const [row] = await tx
      .select({ last: sql<number>`coalesce(max(${assistantTurns.seq}), 0)::int` })
      .from(assistantTurns)
      .where(eq(assistantTurns.conversationId, conversationId));
    return (row?.last ?? 0) + 1;
  }

  /** `undefined`: the person already has a question running from this seat, or the key is taken. */
  async start(tx: TenantTransaction, values: NewTurn): Promise<TurnRow | undefined> {
    const [row] = await tx.insert(assistantTurns).values(values).onConflictDoNothing().returning();
    return row;
  }

  async finish(tx: TenantTransaction, id: string, end: TurnEnd): Promise<void> {
    await tx.update(assistantTurns).set(end).where(eq(assistantTurns.id, id));
  }

  async rate(
    tx: TenantTransaction,
    id: string,
    feedback: string,
    reason: string | null,
  ): Promise<boolean> {
    const rows = await tx
      .update(assistantTurns)
      .set({ feedback, feedbackReason: reason })
      .where(eq(assistantTurns.id, id))
      .returning({ id: assistantTurns.id });
    return rows.length > 0;
  }
}
