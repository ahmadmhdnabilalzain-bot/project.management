import { and, asc, eq, sql } from 'drizzle-orm';
import { meetingMinuteComments } from '../../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';

export type CommentRow = typeof meetingMinuteComments.$inferSelect;

/** Runs inside a `withScope` transaction: a comment the company may not read does not exist. */
export class CommentsRepository {
  /**
   * Held by a comment being made and by the approval, until commit: the approval therefore sees
   * every comment, and none is added to approved minutes. Take it before any row of the minutes.
   * The key is the id as the database writes it: a caller may write it in capital letters.
   */
  async lockMinutes(tx: TenantTransaction, minutesId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${minutesId}::uuid::text, 0))`,
    );
  }

  async list(tx: TenantTransaction, minutesId: string): Promise<CommentRow[]> {
    return tx
      .select()
      .from(meetingMinuteComments)
      .where(eq(meetingMinuteComments.minutesId, minutesId))
      .orderBy(asc(meetingMinuteComments.createdAt), asc(meetingMinuteComments.id));
  }

  async find(
    tx: TenantTransaction,
    projectId: string,
    commentId: string,
  ): Promise<CommentRow | undefined> {
    const [row] = await tx
      .select()
      .from(meetingMinuteComments)
      .where(
        and(
          eq(meetingMinuteComments.projectId, projectId),
          eq(meetingMinuteComments.id, commentId),
        ),
      );
    return row;
  }

  async hasOpen(tx: TenantTransaction, minutesId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: meetingMinuteComments.id })
      .from(meetingMinuteComments)
      .where(
        and(
          eq(meetingMinuteComments.minutesId, minutesId),
          eq(meetingMinuteComments.status, 'open'),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async insert(
    tx: TenantTransaction,
    row: typeof meetingMinuteComments.$inferInsert,
  ): Promise<void> {
    await tx.insert(meetingMinuteComments).values(row);
  }

  /** False when it was answered already. */
  async resolve(
    tx: TenantTransaction,
    commentId: string,
    answer: {
      readonly status: 'accepted' | 'rejected';
      readonly resolutionNote: string | null;
      readonly resolvedBy: string;
      readonly resolvedAt: Date;
    },
  ): Promise<boolean> {
    const rows = await tx
      .update(meetingMinuteComments)
      .set(answer)
      .where(and(eq(meetingMinuteComments.id, commentId), eq(meetingMinuteComments.status, 'open')))
      .returning({ id: meetingMinuteComments.id });
    return rows.length > 0;
  }
}
