import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import {
  deliveries,
  deliveryLines,
  siteStockBalances,
  siteStockLedger,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { DeliveryScope } from './delivery.access.js';

export type BalanceRow = typeof siteStockBalances.$inferSelect;
export type MovementRow = typeof siteStockLedger.$inferSelect;
export type NewMovement = typeof siteStockLedger.$inferInsert;

/** What one balance is of: who keeps the record, whose goods, which approved material. */
export type BalanceKey = Pick<
  BalanceRow,
  'tenantId' | 'projectId' | 'ownerOrgId' | 'holderOrgId' | 'materialSubmittalId'
>;

export interface Held {
  readonly awaitingInspection: number;
  readonly quarantined: number;
}

const inScope = (scope: DeliveryScope) =>
  scope === null
    ? undefined
    : or(
        eq(siteStockBalances.ownerOrgId, scope.organisationId),
        eq(siteStockBalances.holderOrgId, scope.organisationId),
      );

const ofKey = (key: BalanceKey) =>
  and(
    eq(siteStockBalances.projectId, key.projectId),
    eq(siteStockBalances.ownerOrgId, key.ownerOrgId),
    eq(siteStockBalances.holderOrgId, key.holderOrgId),
    eq(siteStockBalances.materialSubmittalId, key.materialSubmittalId),
  );

const heldKey = (row: Omit<BalanceKey, 'tenantId' | 'projectId'>) =>
  `${row.ownerOrgId}|${row.holderOrgId}|${row.materialSubmittalId}`;

export class StockRepository {
  /** The balance of a material, created empty the first time, and locked for this transaction. */
  async open(tx: TenantTransaction, key: BalanceKey, uom: string): Promise<BalanceRow> {
    await tx
      .insert(siteStockBalances)
      .values({ ...key, uom })
      .onConflictDoNothing();
    const [row] = await tx.select().from(siteStockBalances).where(ofKey(key)).for('update');
    if (row === undefined) throw new Error('A stock balance just written was not found.');
    return row;
  }

  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    scope: DeliveryScope,
    options: { readonly lock?: boolean } = {},
  ): Promise<BalanceRow | null> {
    const query = tx
      .select()
      .from(siteStockBalances)
      .where(
        and(
          eq(siteStockBalances.projectId, projectId),
          eq(siteStockBalances.id, id),
          inScope(scope),
        ),
      );
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  list(
    tx: TenantTransaction,
    projectId: string,
    scope: DeliveryScope,
    after: InstantPosition | undefined,
    limit: number,
  ) {
    return tx
      .select({ row: siteStockBalances, at: exactInstant(siteStockBalances.createdAt) })
      .from(siteStockBalances)
      .where(
        and(
          eq(siteStockBalances.projectId, projectId),
          inScope(scope),
          after === undefined
            ? undefined
            : sql`(${siteStockBalances.createdAt}, ${siteStockBalances.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(siteStockBalances.createdAt), desc(siteStockBalances.id))
      .limit(limit);
  }

  /** What of these balances is received and not yet in stock, summed from the delivery lines. */
  async held(
    tx: TenantTransaction,
    projectId: string,
    balances: readonly BalanceRow[],
  ): Promise<(row: BalanceRow) => Held> {
    const materials = [...new Set(balances.map((row) => row.materialSubmittalId))];
    const rows =
      materials.length === 0
        ? []
        : await tx
            .select({
              ownerOrgId: deliveries.ownerOrgId,
              holderOrgId: deliveries.holderOrgId,
              materialSubmittalId: deliveryLines.materialSubmittalId,
              awaitingInspection: sql<string>`coalesce(sum(${deliveryLines.receivedQty}) filter (where ${deliveryLines.state} in ('received', 'awaiting_inspection')), 0)`,
              quarantined: sql<string>`coalesce(sum(${deliveryLines.receivedQty}) filter (where ${deliveryLines.state} = 'quarantined'), 0)`,
            })
            .from(deliveryLines)
            .innerJoin(deliveries, eq(deliveries.id, deliveryLines.deliveryId))
            .where(
              and(
                eq(deliveries.projectId, projectId),
                inArray(deliveryLines.materialSubmittalId, materials),
              ),
            )
            .groupBy(
              deliveries.ownerOrgId,
              deliveries.holderOrgId,
              deliveryLines.materialSubmittalId,
            );
    const held = new Map(
      rows.map((row) => [
        heldKey({ ...row, materialSubmittalId: row.materialSubmittalId ?? '' }),
        {
          awaitingInspection: Number(row.awaitingInspection),
          quarantined: Number(row.quarantined),
        },
      ]),
    );
    return (row) => held.get(heldKey(row)) ?? { awaitingInspection: 0, quarantined: 0 };
  }

  async record(tx: TenantTransaction, movement: NewMovement, onHand: number): Promise<void> {
    await tx.insert(siteStockLedger).values(movement);
    await tx
      .update(siteStockBalances)
      .set({ onHand })
      .where(eq(siteStockBalances.id, movement.balanceId));
  }

  ledger(
    tx: TenantTransaction,
    balanceId: string,
    after: InstantPosition | undefined,
    limit: number,
  ) {
    return tx
      .select({ row: siteStockLedger, at: exactInstant(siteStockLedger.recordedAt) })
      .from(siteStockLedger)
      .where(
        and(
          eq(siteStockLedger.balanceId, balanceId),
          after === undefined
            ? undefined
            : sql`(${siteStockLedger.recordedAt}, ${siteStockLedger.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(siteStockLedger.recordedAt), desc(siteStockLedger.id))
      .limit(limit);
  }
}
