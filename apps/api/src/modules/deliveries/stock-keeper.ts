/** The one place that changes stock on hand: a ledger row and the balance, in one transaction. */
import type { AdjustmentKind, MovementType } from '@pm/contracts';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { stockInsufficient, stockUnitMismatch } from './delivery.errors.js';
import type { DeliveryLineRow, DeliveryRow } from './delivery.repository.js';
import type { BalanceRow, StockRepository } from './stock.repository.js';

/** Quantities are kept to three places; sums are rounded so that 0.1 + 0.2 is 0.3. */
const PLACES = 1000;
const rounded = (value: number): number => Math.round(value * PLACES) / PLACES;
const unitOf = (uom: string): string => uom.trim().toLowerCase();

export interface Movement {
  readonly type: MovementType;
  readonly delta: number;
  readonly actor: { readonly userId: string; readonly organisationId: string };
  readonly deliveryLineId?: string;
  readonly issuedToWbsNodeId?: string;
  readonly adjustmentKind?: AdjustmentKind;
  readonly reason?: string | null;
}

export class StockKeeper {
  constructor(
    private readonly repository: StockRepository,
    private readonly clock: Clock,
  ) {}

  /**
   * The balance of a received line's material, locked. `null` for a line with no approved
   * material: it is never stock (DS-2). A line in another unit than the balance is refused.
   */
  async balanceOf(
    tx: TenantTransaction,
    delivery: DeliveryRow,
    line: DeliveryLineRow,
  ): Promise<BalanceRow | null> {
    const { materialSubmittalId } = line;
    if (materialSubmittalId === null) return null;
    const { tenantId, projectId, ownerOrgId, holderOrgId } = delivery;
    const balance = await this.repository.open(
      tx,
      { tenantId, projectId, ownerOrgId, holderOrgId, materialSubmittalId },
      line.uom,
    );
    if (unitOf(balance.uom) !== unitOf(line.uom)) throw stockUnitMismatch();
    return balance;
  }

  /** Adds or takes goods. The balance must be the one locked in this transaction. */
  async move(tx: TenantTransaction, balance: BalanceRow, movement: Movement): Promise<number> {
    const onHand = rounded(balance.onHand + movement.delta);
    if (onHand < 0) throw stockInsufficient();
    const now = this.clock.now();
    const { actor, ...rest } = movement;
    await this.repository.record(
      tx,
      {
        ...rest,
        tenantId: balance.tenantId,
        projectId: balance.projectId,
        balanceId: balance.id,
        actorUserId: actor.userId,
        actorOrgId: actor.organisationId,
        occurredOn: dubaiDateOf(now),
        recordedAt: now,
      },
      onHand,
    );
    return onHand;
  }
}
