import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { secondFactorResets } from './second-factor-reset.schema.js';

export type SecondFactorResetRow = typeof secondFactorResets.$inferSelect;

export class SecondFactorResetRepository {
  /** The new request, or `undefined` while one for this person is still waiting. */
  async insert(
    tx: TenantTransaction,
    values: {
      id: string;
      tenantId: string;
      membershipId: string;
      userId: string;
      requestedBy: string;
    },
  ): Promise<string | undefined> {
    const [row] = await tx
      .insert(secondFactorResets)
      .values(values)
      .onConflictDoNothing()
      .returning({ id: secondFactorResets.id });
    return row?.id;
  }

  async openFor(tx: TenantTransaction, userId: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: secondFactorResets.id })
      .from(secondFactorResets)
      .where(
        and(
          eq(secondFactorResets.userId, userId),
          inArray(secondFactorResets.status, ['queued', 'running']),
        ),
      );
    return row?.id;
  }

  async latestFor(
    tx: TenantTransaction,
    membershipId: string,
  ): Promise<SecondFactorResetRow | undefined> {
    const [row] = await tx
      .select()
      .from(secondFactorResets)
      .where(eq(secondFactorResets.membershipId, membershipId))
      .orderBy(desc(secondFactorResets.requestedAt), desc(secondFactorResets.id))
      .limit(1);
    return row;
  }

  async find(tx: TenantTransaction, id: string): Promise<SecondFactorResetRow | undefined> {
    const [row] = await tx.select().from(secondFactorResets).where(eq(secondFactorResets.id, id));
    return row;
  }

  /** Which delivery this is. */
  async countAttempt(tx: TenantTransaction, id: string): Promise<number> {
    const [row] = await tx
      .update(secondFactorResets)
      .set({ attempts: sql`${secondFactorResets.attempts} + 1` })
      .where(eq(secondFactorResets.id, id))
      .returning({ attempts: secondFactorResets.attempts });
    return row?.attempts ?? 1;
  }

  async complete(tx: TenantTransaction, id: string): Promise<void> {
    await tx
      .update(secondFactorResets)
      .set({ completedAt: sql`now()` })
      .where(eq(secondFactorResets.id, id));
  }

  /**
   * Who the identity provider knows this person as. Answered to the worker alone: a request,
   * which has a person, is told nothing.
   */
  async signInSubject(
    tx: TenantTransaction,
    userId: string,
    issuer: string,
  ): Promise<string | null> {
    const { rows } = await tx.execute<{ subject: string | null }>(
      sql`select second_factor_reset_subject(${userId}::uuid, ${issuer}) as subject`,
    );
    return rows[0]?.subject ?? null;
  }
}
