/**
 * The monthly budget (design §2.2). Every change of a period is one conditional statement, and a
 * reservation row changes state once: it decides, and the period follows only when it changed.
 */
import { and, count, eq, gt, lt, sql } from 'drizzle-orm';
import {
  aiBudgetPeriods,
  aiBudgetReservations,
  aiFeatureSettings,
  aiProjectFeatureSettings,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type AiFeature, ASSISTANT } from '../settings/ai-feature.js';

/** The first day of the month of an instant, in UTC. */
export const periodStartOf = (at: Date): string => `${at.toISOString().slice(0, 7)}-01`;

export interface ClosedReservation {
  readonly periodId: string;
  readonly amountMicroUsd: number;
}

const ofTurn = (turnId: string) => eq(aiBudgetReservations.turnId, turnId);

export class AiBudgetRepository {
  constructor(readonly of: AiFeature = ASSISTANT) {}

  /**
   * The monthly budget as set now, or `undefined` while nothing may be spent. The month's row
   * outlives a change of the setting, so the setting decides; the share lock makes a switch-off or
   * a lower budget wait for this reservation.
   */
  async openBudget(tx: TenantTransaction): Promise<number | undefined> {
    const [row] = await tx
      .select({ budget: aiFeatureSettings.monthlyBudgetMicroUsd })
      .from(aiFeatureSettings)
      .where(
        and(
          eq(aiFeatureSettings.feature, this.of.feature),
          eq(aiFeatureSettings.enabled, true),
          eq(aiFeatureSettings.statementVersion, this.of.statementVersion),
        ),
      )
      .for('share');
    return row?.budget;
  }

  /**
   * Whether the project still has the feature on, held until the transaction ends. Where a project
   * without a row is on, the row is made here so that a first switch-off has something to wait for.
   */
  async isProjectOpen(
    tx: TenantTransaction,
    tenantId: string,
    projectId: string,
  ): Promise<boolean> {
    if (this.of.projectDefaultOn) {
      await tx
        .insert(aiProjectFeatureSettings)
        .values({ tenantId, projectId, feature: this.of.feature, enabled: true })
        .onConflictDoNothing();
    }
    const rows = await tx
      .select({ enabled: aiProjectFeatureSettings.enabled })
      .from(aiProjectFeatureSettings)
      .where(
        and(
          eq(aiProjectFeatureSettings.projectId, projectId),
          eq(aiProjectFeatureSettings.feature, this.of.feature),
          eq(aiProjectFeatureSettings.enabled, true),
        ),
      )
      .for('share');
    return rows.length > 0;
  }

  /** Creates the month's row from the tenant's setting; nothing for a tenant that is not enabled. */
  async ensurePeriod(tx: TenantTransaction, periodStart: string): Promise<void> {
    await tx.execute(sql`
      insert into ai_budget_periods (tenant_id, feature, period_start, limit_micro_usd)
      select ${aiFeatureSettings.tenantId}, ${aiFeatureSettings.feature}, ${periodStart}::date,
             ${aiFeatureSettings.monthlyBudgetMicroUsd}
        from ${aiFeatureSettings}
       where ${aiFeatureSettings.feature} = ${this.of.feature} and ${aiFeatureSettings.enabled}
      on conflict (tenant_id, feature, period_start) do nothing`);
  }

  async periodId(tx: TenantTransaction, periodStart: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: aiBudgetPeriods.id })
      .from(aiBudgetPeriods)
      .where(
        and(
          eq(aiBudgetPeriods.feature, this.of.feature),
          eq(aiBudgetPeriods.periodStart, periodStart),
        ),
      );
    return row?.id;
  }

  /**
   * `false`: the amount does not fit into what is left, overshoot counted. The period's limit can
   * stand above the budget after a reduction, so what is released must not be spendable again.
   */
  async take(
    tx: TenantTransaction,
    periodId: string,
    amount: number,
    budget: number,
  ): Promise<boolean> {
    const rows = await tx
      .update(aiBudgetPeriods)
      .set({ reservedMicroUsd: sql`${aiBudgetPeriods.reservedMicroUsd} + ${amount}` })
      .where(
        and(
          eq(aiBudgetPeriods.id, periodId),
          sql`${aiBudgetPeriods.reservedMicroUsd} + ${aiBudgetPeriods.spentMicroUsd} + ${aiBudgetPeriods.overshootMicroUsd} + ${amount} <= least(${aiBudgetPeriods.limitMicroUsd}, ${budget}::bigint)`,
        ),
      )
      .returning({ id: aiBudgetPeriods.id });
    return rows.length > 0;
  }

  async insertReservation(
    tx: TenantTransaction,
    values: typeof aiBudgetReservations.$inferInsert,
  ): Promise<void> {
    await tx.insert(aiBudgetReservations).values(values);
  }

  /** `false`: there is no reservation left to spend from. */
  async extend(tx: TenantTransaction, turnId: string, expiresAt: Date): Promise<boolean> {
    const rows = await tx
      .update(aiBudgetReservations)
      .set({ expiresAt })
      .where(and(ofTurn(turnId), eq(aiBudgetReservations.state, 'reserved')))
      .returning({ turnId: aiBudgetReservations.turnId });
    if (rows.length > 0) return true;
    const [row] = await tx
      .select({ state: aiBudgetReservations.state })
      .from(aiBudgetReservations)
      .where(ofTurn(turnId));
    return row?.state === 'settled';
  }

  /** `undefined`: the reservation was already settled or released. */
  async close(
    tx: TenantTransaction,
    turnId: string,
    actual: number | null,
  ): Promise<ClosedReservation | undefined> {
    const [row] = await tx
      .update(aiBudgetReservations)
      .set(
        actual === null
          ? { state: 'released' }
          : {
              state: 'settled',
              settledMicroUsd: sql`least(${actual}::bigint, ${aiBudgetReservations.amountMicroUsd})`,
            },
      )
      .where(and(ofTurn(turnId), eq(aiBudgetReservations.state, 'reserved')))
      .returning({
        periodId: aiBudgetReservations.periodId,
        amountMicroUsd: aiBudgetReservations.amountMicroUsd,
      });
    return row;
  }

  /** Takes the closed reservation out of `reserved` and books what it cost. */
  async book(tx: TenantTransaction, closed: ClosedReservation, actual: number): Promise<void> {
    const { periodId, amountMicroUsd: held } = closed;
    await tx
      .update(aiBudgetPeriods)
      .set({
        reservedMicroUsd: sql`${aiBudgetPeriods.reservedMicroUsd} - ${held}`,
        spentMicroUsd: sql`${aiBudgetPeriods.spentMicroUsd} + ${Math.min(actual, held)}`,
        overshootMicroUsd: sql`${aiBudgetPeriods.overshootMicroUsd} + ${Math.max(actual - held, 0)}`,
      })
      .where(eq(aiBudgetPeriods.id, periodId));
  }

  /**
   * A settle that arrives after the sweeper released the reservation: the money was spent, so it
   * is counted as overshoot. `false` for a turn that was settled before, or never reserved.
   */
  async bookLate(tx: TenantTransaction, turnId: string, actual: number): Promise<boolean> {
    const [row] = await tx
      .select({ periodId: aiBudgetReservations.periodId })
      .from(aiBudgetReservations)
      .where(and(ofTurn(turnId), eq(aiBudgetReservations.state, 'released')))
      .for('update');
    if (!row) return false;
    await tx
      .update(aiBudgetReservations)
      .set({ state: 'settled', settledMicroUsd: 0 })
      .where(ofTurn(turnId));
    await tx
      .update(aiBudgetPeriods)
      .set({ overshootMicroUsd: sql`${aiBudgetPeriods.overshootMicroUsd} + ${actual}` })
      .where(eq(aiBudgetPeriods.id, row.periodId));
    return true;
  }

  async expiredTurns(tx: TenantTransaction, now: Date, limit: number): Promise<string[]> {
    const rows = await tx
      .select({ turnId: aiBudgetReservations.turnId })
      .from(aiBudgetReservations)
      .where(
        and(eq(aiBudgetReservations.state, 'reserved'), lt(aiBudgetReservations.expiresAt, now)),
      )
      .limit(limit);
    return rows.map((row) => row.turnId);
  }

  /**
   * Holds every other reservation of this person until the transaction ends. The one running
   * question is per seat, so without it several projects could each pass the hourly count.
   */
  async lockAsker(tx: TenantTransaction, userId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`ai.asker:${userId}`}, 0))`,
    );
  }

  /**
   * How many turns of this feature the person has started since `since`, whatever became of them.
   */
  async askedSince(tx: TenantTransaction, userId: string, since: Date): Promise<number> {
    const [row] = await tx
      .select({ asked: count() })
      .from(aiBudgetReservations)
      .innerJoin(aiBudgetPeriods, eq(aiBudgetPeriods.id, aiBudgetReservations.periodId))
      .where(
        and(
          eq(aiBudgetPeriods.feature, this.of.feature),
          eq(aiBudgetReservations.askedBy, userId),
          gt(aiBudgetReservations.reservedAt, since),
        ),
      );
    return row?.asked ?? 0;
  }
}
