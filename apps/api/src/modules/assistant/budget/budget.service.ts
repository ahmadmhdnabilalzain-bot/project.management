import { ASSISTANT_LIMITS } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  AssistantBudgetExhaustedError,
  AssistantNotEnabledError,
  AssistantRateLimitedError,
} from '../assistant.errors.js';
import { type AiBudgetRepository, periodStartOf } from './budget.repository.js';

/** Whose money and whose turn: `userId` is `null` for the sweeper. */
export interface BudgetTurn {
  readonly tenantId: string;
  readonly turnId: string;
  readonly userId: string | null;
  /** The project asked about, whose own switch is held with the reservation. */
  readonly projectId?: string;
}

export interface BudgetDependencies {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly repository: AiBudgetRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly now?: () => Date;
}

const SWEEP_BATCH = 200;
const HOUR_MS = 3_600_000;

export class AiBudgetService {
  constructor(private readonly deps: BudgetDependencies) {}

  /** Reserves before a model is called, or refuses: `not enabled` is told from `used up`. */
  async reserve(
    turn: BudgetTurn,
    amount: number = ASSISTANT_LIMITS.reservationMicroUsd,
    ttlSeconds: number = ASSISTANT_LIMITS.reservationTtlSeconds,
  ): Promise<void> {
    const { database, repository } = this.deps;
    const { tenantId, projectId } = turn;
    const take = async (tx: TenantTransaction): Promise<void> => {
      const budget = await repository.openBudget(tx);
      if (budget === undefined) throw new AssistantNotEnabledError();
      if (projectId !== undefined && !(await repository.isProjectOpen(tx, tenantId, projectId))) {
        throw new AssistantNotEnabledError();
      }
      if (turn.userId !== null) await this.holdRate(tx, turn.userId);
      const periodStart = periodStartOf(this.now());
      await repository.ensurePeriod(tx, periodStart);
      const periodId = await repository.periodId(tx, periodStart);
      if (periodId === undefined) throw new AssistantNotEnabledError();
      if (!(await repository.take(tx, periodId, amount, budget))) {
        throw new AssistantBudgetExhaustedError();
      }
      const ttl = ttlSeconds * 1_000;
      await repository.insertReservation(tx, {
        tenantId: turn.tenantId,
        turnId: turn.turnId,
        askedBy: turn.userId,
        periodId,
        amountMicroUsd: amount,
        // The same clock the hourly count reads by.
        reservedAt: this.now(),
        expiresAt: new Date(this.now().getTime() + ttl),
      });
      await this.record(tx, turn, 'ai.budget.reserved', { amount });
    };
    // The project's row is only visible to a transaction bound to the project.
    await (projectId === undefined
      ? database.withTenant(tenantId, take)
      : database.withScope({ tenantId, projectId }, take));
  }

  /**
   * Keeps a reservation alive before the money is spent. `false`: it was released, so the model
   * must not be called. A settled one is already paid for, so a repeat may go on.
   */
  async renew(turn: BudgetTurn, ttlSeconds: number): Promise<boolean> {
    const expiresAt = new Date(this.now().getTime() + ttlSeconds * 1_000);
    return this.deps.database.withTenant(turn.tenantId, (tx) =>
      this.deps.repository.extend(tx, turn.turnId, expiresAt),
    );
  }

  /** Books what the turn cost. Safe to repeat, and safe after the sweeper released it. */
  async settle(turn: BudgetTurn, actual: number): Promise<void> {
    const { database, repository } = this.deps;
    await database.withTenant(turn.tenantId, async (tx) => {
      const closed = await repository.close(tx, turn.turnId, actual);
      if (closed) {
        await repository.book(tx, closed, actual);
        await this.record(tx, turn, 'ai.budget.settled', { actual });
      } else if (await repository.bookLate(tx, turn.turnId, actual)) {
        await this.record(tx, turn, 'ai.budget.late_settle_counted', { actual });
      }
    });
  }

  /** Gives back a reservation of a turn that cost nothing. */
  async release(turn: BudgetTurn): Promise<boolean> {
    return this.deps.database.withTenant(turn.tenantId, (tx) => this.releaseIn(tx, turn));
  }

  /** Releases what a turn that died left reserved (design §2.4). */
  async sweep(tenantId: string, signal?: AbortSignal): Promise<number> {
    const { database, repository } = this.deps;
    const expired = await database.withTenant(tenantId, (tx) =>
      repository.expiredTurns(tx, this.now(), SWEEP_BATCH),
    );
    let released = 0;
    for (const turnId of expired) {
      // The rest is found again by the next run.
      if (signal?.aborted) break;
      if (await this.release({ tenantId, turnId, userId: null })) released += 1;
    }
    return released;
  }

  /** The feature's own limit on how much one person may ask in an hour, if it has one. */
  private async holdRate(tx: TenantTransaction, userId: string): Promise<void> {
    const { repository } = this.deps;
    const limit = repository.of.turnsPerHour;
    if (limit === undefined) return;
    await repository.lockAsker(tx, userId);
    const since = new Date(this.now().getTime() - HOUR_MS);
    if ((await repository.askedSince(tx, userId, since)) >= limit) {
      throw new AssistantRateLimitedError();
    }
  }

  private async releaseIn(tx: TenantTransaction, turn: BudgetTurn): Promise<boolean> {
    const closed = await this.deps.repository.close(tx, turn.turnId, null);
    if (!closed) return false;
    await this.deps.repository.book(tx, { ...closed }, 0);
    await this.record(tx, turn, 'ai.budget.released', { feature: this.deps.repository.of.feature });
    return true;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private async record(
    tx: TenantTransaction,
    turn: BudgetTurn,
    action: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: turn.userId === null ? 'system' : 'user',
      actorId: turn.userId,
      action,
      recordType: 'ai_budget_reservation',
      recordId: turn.turnId,
      after,
    });
  }
}
