import { desc, eq, sql } from 'drizzle-orm';
import { memberships } from '../../../platform/database/schema/memberships.js';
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

  /**
   * The person's latest request, whichever of their companies it came through. While one is
   * waiting it is the latest, as no second one is written.
   */
  async latestFor(
    tx: TenantTransaction,
    userId: string,
  ): Promise<SecondFactorResetRow | undefined> {
    const [row] = await tx
      .select()
      .from(secondFactorResets)
      .where(eq(secondFactorResets.userId, userId))
      .orderBy(desc(secondFactorResets.requestedAt), desc(secondFactorResets.id))
      .limit(1);
    return row;
  }

  async find(tx: TenantTransaction, id: string): Promise<SecondFactorResetRow | undefined> {
    const [row] = await tx.select().from(secondFactorResets).where(eq(secondFactorResets.id, id));
    return row;
  }

  /**
   * Notes which factors this reset removes, and that one may be gone, before any is. The first
   * note stands: the answer is what it holds, whatever a later try found.
   */
  async chooseRemoval(
    tx: TenantTransaction,
    id: string,
    found: readonly string[],
  ): Promise<readonly string[]> {
    const noted = sql`coalesce(${secondFactorResets.removalFactorIds}, ${sql.param([...found])}::text[])`;
    const [row] = await tx
      .update(secondFactorResets)
      .set({
        removalFactorIds: noted,
        removalStarted: sql`${secondFactorResets.removalStarted} or cardinality(${noted}) > 0`,
      })
      .where(eq(secondFactorResets.id, id))
      .returning({ chosen: secondFactorResets.removalFactorIds });
    if (row?.chosen == null) throw new Error(`Second factor reset ${id} is not there.`);
    return row.chosen;
  }

  /** The person, and the company through which their reset was asked for. */
  async subjectOf(
    tx: TenantTransaction,
    id: string,
  ): Promise<{ userId: string; organisationId: string } | undefined> {
    const [row] = await tx
      .select({ userId: secondFactorResets.userId, organisationId: memberships.organisationId })
      .from(secondFactorResets)
      .innerJoin(memberships, eq(memberships.id, secondFactorResets.membershipId))
      .where(eq(secondFactorResets.id, id));
    return row;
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
