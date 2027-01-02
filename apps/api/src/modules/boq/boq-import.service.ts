/**
 * Loading a whole bill from a file. An item of the same number, unit and kind keeps its identity,
 * its price and its build-up; every other item of the draft is replaced, and its price goes with it.
 */
import { randomUUID } from 'node:crypto';
import type { BoqImportResult } from '@pm/contracts';
import { normaliseUnit, type BoqQuantities, type BoqQuantityItem } from '@pm/boq-sheet';
import { inArray } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { BoqCaller } from './boq.access.js';
import { type BoqAudit, noteBill } from './boq.audit.js';
import * as repository from './boq.repository.js';
import type { BoqService } from './boq.service.js';
import { boqImportRefused, redactedPriceError } from './boq.errors.js';
import { amountFaults, amountFits, sameQuantity } from './boq.import.js';
import { boqItemPrice } from './persistence/schema.js';
import { buildUpsOf, insertBuildUps } from './rates/rates.repository.js';

type Identity = Pick<repository.StoredItem, 'itemNo' | 'unit' | 'kind'>;
// A unit typed by hand and the same one read from a file are spelled differently: m3 and m³.
const identityOf = ({ itemNo, unit, kind }: Identity) =>
  JSON.stringify([itemNo, normaliseUnit(unit), kind]);

export class BoqImportService {
  constructor(
    private readonly bills: BoqService,
    private readonly audit: BoqAudit,
  ) {}

  async load(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    quantities: BoqQuantities,
  ): Promise<BoqImportResult> {
    const { revision } = await this.bills.read(tx, caller, billId, 'boq:edit', { lock: true });
    const before = new Map(
      (await repository.allItems(tx, revision.id)).map((item) => [identityOf(item), item]),
    );
    const scope = {
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      billId,
      revisionId: revision.id,
    };
    const sectionIds = quantities.sections.map(() => randomUUID());
    const items = quantities.items.map((item, index) =>
      this.row(item, index, before.get(identityOf(item)), sectionIds),
    );
    const kept = await this.pricesOf(
      tx,
      items.map((item) => item.id),
    );
    this.assertMayMove(caller, items, kept, before.values());
    this.assertAmounts(items, kept, quantities);
    const buildUps = await buildUpsOf(
      tx,
      items.map((item) => item.id),
    );
    await repository.clearRevision(tx, revision.id);
    await repository.insertSections(
      tx,
      quantities.sections.map((section) => ({
        ...scope,
        id: sectionIds[section.key] ?? randomUUID(),
        parentId: section.parent === null ? null : (sectionIds[section.parent] ?? null),
        sortNo: section.key + 1,
        code: section.code,
        title: section.title,
      })),
    );
    await repository.insertItems(
      tx,
      items.map((item) => ({ ...item, ...scope })),
    );
    await this.restore(tx, kept);
    await insertBuildUps(tx, buildUps);
    const result = { sectionCount: sectionIds.length, itemCount: items.length };
    await noteBill(this.audit, tx, caller, 'boq.imported', billId, result);
    return result;
  }

  /** A file that moves the quantity of a priced line, from who may not see prices, is refused. */
  private assertMayMove(
    caller: BoqCaller,
    items: readonly { id: string; quantity: string }[],
    kept: readonly (typeof boqItemPrice.$inferSelect)[],
    before: Iterable<repository.StoredItem>,
  ): void {
    const priced = new Set(kept.map((price) => price.itemId));
    const was = new Map([...before].map((item) => [item.id, item.quantity]));
    const moves = items.some(
      (item) => priced.has(item.id) && !sameQuantity(was.get(item.id) ?? '', item.quantity),
    );
    if (moves) this.bills.requirePriceSight(caller);
  }

  /** A price that stays on an item must still fit the quantity the file gives it. */
  private assertAmounts(
    items: readonly { id: string; quantity: string }[],
    kept: readonly (typeof boqItemPrice.$inferSelect)[],
    { items: read }: BoqQuantities,
  ): void {
    const rates = new Map(kept.map((price) => [price.itemId, price.rateMinor]));
    const past = items.flatMap((item, index) =>
      amountFits(item.quantity, rates.get(item.id) ?? null) ? [] : [read[index]?.row ?? 0],
    );
    if (past.length > 0) throw boqImportRefused(amountFaults(past, 'quantity'));
  }

  private row(
    { row: _, section, ...item }: BoqQuantityItem,
    index: number,
    known: repository.StoredItem | undefined,
    sectionIds: readonly string[],
  ) {
    const id = known?.id ?? randomUUID();
    return {
      ...item,
      id,
      lineageId: known?.lineageId ?? id,
      sectionId: section === null ? null : (sectionIds[section] ?? null),
      sortNo: index + 1,
    };
  }

  /** Prices are read to be put back as they were; none leaves this class. */
  private pricesOf(tx: TenantTransaction, itemIds: readonly string[]) {
    return tx
      .select()
      .from(boqItemPrice)
      .where(inArray(boqItemPrice.itemId, [...itemIds]));
  }

  private async restore(
    tx: TenantTransaction,
    prices: readonly (typeof boqItemPrice.$inferSelect)[],
  ): Promise<void> {
    try {
      for (let at = 0; at < prices.length; at += 500) {
        await tx.insert(boqItemPrice).values(prices.slice(at, at + 500));
      }
    } catch (error) {
      throw redactedPriceError(error);
    }
  }
}
