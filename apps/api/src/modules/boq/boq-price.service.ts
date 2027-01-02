/**
 * The working prices of a bill. The only code that reads or writes an amount of a bill; nothing of
 * it goes into a log, an audit entry or an answer of another route.
 */
import {
  BOQ_CURRENCY,
  type BoqItemPrice,
  type BoqPriceImportResult,
  type BoqPriceInput,
  type BoqPriceList,
} from '@pm/contracts';
import { amountMinor, type BoqRate, parseDecimal, QUANTITY_SCALE } from '@pm/boq-sheet';
import { and, eq, sql } from 'drizzle-orm';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { BoqCaller } from './boq.access.js';
import { type BoqAudit, noteBill } from './boq.audit.js';
import {
  boqAmountTooLarge,
  boqImportRefused,
  boqItemNotFound,
  boqKindMismatch,
  redactedPriceError,
} from './boq.errors.js';
import { amountFaults, amountFits, kindFaults, rateFits } from './boq.import.js';
import * as repository from './boq.repository.js';
import type { BoqService } from './boq.service.js';
import { boqAgreedPrice } from './persistence/review-schema.js';
import { boqItemPrice } from './persistence/schema.js';

type StoredPrice = typeof boqItemPrice.$inferSelect;
type PriceRow = Pick<
  StoredPrice,
  'itemId' | 'rateMinor' | 'lumpSumMinor' | 'fromBuildUp' | 'rowVersion'
>;
interface Amounts {
  readonly rateMinor: bigint | null;
  readonly lumpSumMinor: bigint | null;
}

export interface BoqPriceDependencies {
  readonly bills: BoqService;
  readonly audit: BoqAudit;
  readonly clock: Clock;
}

const amountsOf = (price: BoqPriceInput): Amounts =>
  'rateMinor' in price
    ? { rateMinor: BigInt(price.rateMinor), lumpSumMinor: null }
    : { rateMinor: null, lumpSumMinor: BigInt(price.lumpSumMinor) };

function amountOf(item: repository.StoredItem, price: Amounts): bigint {
  if (price.lumpSumMinor !== null) return price.lumpSumMinor;
  const quantity = parseDecimal(item.quantity, QUANTITY_SCALE) ?? 0n;
  return amountMinor(quantity, price.rateMinor ?? 0n);
}

const wireNumber = (value: bigint | null) => (value === null ? null : Number(value));

const columnsOf = (item: repository.StoredItem, price: Amounts) => ({
  rateMinor: wireNumber(price.rateMinor),
  lumpSumMinor: wireNumber(price.lumpSumMinor),
  amountMinor: Number(amountOf(item, price)),
});

const priceView = (
  item: repository.StoredItem,
  stored: PriceRow,
  agreed?: Amounts,
): BoqItemPrice => ({
  itemId: item.id,
  currency: BOQ_CURRENCY,
  ...columnsOf(item, stored),
  fromBuildUp: stored.fromBuildUp,
  rowVersion: stored.rowVersion,
  agreed: agreed === undefined ? null : columnsOf(item, agreed),
});

export class BoqPriceService {
  constructor(private readonly deps: BoqPriceDependencies) {}

  async list(tx: TenantTransaction, caller: BoqCaller, billId: string): Promise<BoqPriceList> {
    const { bill, revision } = await this.deps.bills.read(tx, caller, billId, 'boq:view_price');
    const items = new Map(
      (await repository.allItems(tx, revision.id)).map((item) => [item.id, item]),
    );
    // The working prices are the owner's alone; the employer reads what was agreed with each send.
    const isOwner = bill.ownerOrgId === caller.principal.orgId;
    const frozen = await this.agreedPrices(tx, revision.id);
    const stored = isOwner ? await this.pricesOfBill(tx, billId) : frozen;
    // The owner reads what it sent beside what it works on now.
    const agreed = new Map(isOwner ? frozen.map((price) => [price.itemId, price]) : []);
    let total = 0n;
    let agreedTotal = 0n;
    const prices = stored.flatMap((price) => {
      const item = items.get(price.itemId);
      if (item === undefined) return [];
      total += amountOf(item, price);
      const sent = agreed.get(item.id);
      if (sent !== undefined) agreedTotal += amountOf(item, sent);
      return [priceView(item, price, sent)];
    });
    return {
      prices,
      totalMinor: total.toString(),
      currency: BOQ_CURRENCY,
      basis: isOwner ? 'working' : 'agreed',
      agreedTotalMinor: agreed.size === 0 ? null : agreedTotal.toString(),
    };
  }

  async put(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    itemId: string,
    input: BoqPriceInput,
    expectedRowVersion: number | undefined,
  ): Promise<BoqItemPrice> {
    const { bill, revision } = await this.deps.bills.read(tx, caller, billId, 'boq:edit_price', {
      lock: true,
    });
    const item = await repository.findItem(tx, revision.id, itemId);
    if (item === undefined) throw boqItemNotFound();
    if ('rateMinor' in input !== (item.kind === 'measured')) throw boqKindMismatch();
    const [stored] = await tx.select().from(boqItemPrice).where(eq(boqItemPrice.itemId, itemId));
    if (stored?.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion ?? 0, stored?.rowVersion ?? 0);
    }
    const amounts = amountsOf(input);
    if (!amountFits(item.quantity, amounts.rateMinor)) throw boqAmountTooLarge();
    const written = await this.write(tx, caller, bill, [{ itemId, ...amounts }]);
    const price = written[0];
    if (price === undefined) throw new Error(`Price of item ${itemId} cannot be read back.`);
    await noteBill(this.deps.audit, tx, caller, 'boq.price_set', billId, { itemId });
    const sent = (await this.agreedPrices(tx, revision.id)).find((row) => row.itemId === itemId);
    return priceView(item, price, sent);
  }

  /** All or nothing: a rate on a sum, or a sum on a measured item, refuses the file. */
  async load(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    rates: readonly BoqRate[],
  ): Promise<BoqPriceImportResult> {
    const { bill, revision } = await this.deps.bills.read(tx, caller, billId, 'boq:edit_price', {
      lock: true,
    });
    const items = new Map(
      (await repository.allItems(tx, revision.id)).map((item) => [item.itemNo, item]),
    );
    const matched = rates.flatMap((rate) => {
      const item = items.get(rate.itemNo);
      return item === undefined ? [] : [{ rate, item }];
    });
    const wrong = matched.filter(({ rate, item }) => !rateFits(rate, item.kind as 'measured'));
    if (wrong.length > 0) throw boqImportRefused(kindFaults(wrong.map(({ rate }) => rate)));
    const past = matched.filter(
      ({ rate, item }) => 'rateMinor' in rate && !amountFits(item.quantity, rate.rateMinor),
    );
    if (past.length > 0) {
      const rows = past.map(({ rate }) => rate.row);
      throw boqImportRefused(amountFaults(rows, 'rate'));
    }
    await this.write(
      tx,
      caller,
      bill,
      matched.map(({ rate, item }) => ({
        itemId: item.id,
        rateMinor: 'rateMinor' in rate ? rate.rateMinor : null,
        lumpSumMinor: 'lumpSumMinor' in rate ? rate.lumpSumMinor : null,
      })),
    );
    const result = { priced: matched.length, unmatched: rates.length - matched.length };
    await noteBill(this.deps.audit, tx, caller, 'boq.prices_imported', billId, result);
    return result;
  }

  async isFromBuildUp(tx: TenantTransaction, itemId: string): Promise<boolean> {
    const [price] = await tx
      .select({ fromBuildUp: boqItemPrice.fromBuildUp })
      .from(boqItemPrice)
      .where(eq(boqItemPrice.itemId, itemId));
    return price?.fromBuildUp ?? false;
  }

  /** The price stays; it no longer says it came from the build-up. */
  async forgetBuildUp(tx: TenantTransaction, itemId: string): Promise<void> {
    await tx
      .update(boqItemPrice)
      .set({ fromBuildUp: false })
      .where(and(eq(boqItemPrice.itemId, itemId), eq(boqItemPrice.fromBuildUp, true)));
  }

  /** The rate of a build-up becomes the price. The caller has checked the bill and the item. */
  async useBuiltRate(
    tx: TenantTransaction,
    caller: BoqCaller,
    bill: repository.StoredBill,
    item: repository.StoredItem,
    rateMinor: bigint,
  ): Promise<BoqItemPrice> {
    const amounts = { itemId: item.id, rateMinor, lumpSumMinor: null, fromBuildUp: true };
    const [price] = await this.write(tx, caller, bill, [amounts]);
    if (price === undefined) throw new Error(`Price of item ${item.id} cannot be read back.`);
    await noteBill(this.deps.audit, tx, caller, 'boq.price_set', bill.id, { itemId: item.id });
    const sent = await this.agreedPrices(tx, item.revisionId);
    return priceView(
      item,
      price,
      sent.find((row) => row.itemId === item.id),
    );
  }

  private async agreedPrices(tx: TenantTransaction, revisionId: string): Promise<PriceRow[]> {
    const rows = await tx
      .select()
      .from(boqAgreedPrice)
      .where(eq(boqAgreedPrice.revisionId, revisionId));
    // A frozen price is never changed, so it has one version.
    // How a company built its rate is not part of what it sent.
    return rows.map((row) => ({ ...row, fromBuildUp: false, rowVersion: 1 }));
  }

  private pricesOfBill(tx: TenantTransaction, billId: string): Promise<StoredPrice[]> {
    return tx.select().from(boqItemPrice).where(eq(boqItemPrice.billId, billId));
  }

  private async write(
    tx: TenantTransaction,
    caller: BoqCaller,
    bill: repository.StoredBill,
    prices: readonly (Amounts & { itemId: string; fromBuildUp?: boolean })[],
  ): Promise<StoredPrice[]> {
    const common = {
      tenantId: bill.tenantId,
      projectId: bill.projectId,
      billId: bill.id,
      ownerOrgId: bill.ownerOrgId,
      currency: BOQ_CURRENCY,
      updatedBy: caller.principal.userId,
      updatedAt: this.deps.clock.now(),
    };
    const written: StoredPrice[] = [];
    try {
      for (let at = 0; at < prices.length; at += 500) {
        const rows = await tx
          .insert(boqItemPrice)
          .values(
            prices
              .slice(at, at + 500)
              // A typed or loaded price did not come from a build-up.
              .map((price) => ({ fromBuildUp: false, ...price, ...common })),
          )
          .onConflictDoUpdate({
            target: boqItemPrice.itemId,
            set: {
              currency: sql`excluded.currency`,
              rateMinor: sql`excluded.rate_minor`,
              lumpSumMinor: sql`excluded.lump_sum_minor`,
              fromBuildUp: sql`excluded.from_build_up`,
              updatedBy: sql`excluded.updated_by`,
              updatedAt: sql`excluded.updated_at`,
            },
          })
          .returning();
        written.push(...rows);
      }
    } catch (error) {
      throw redactedPriceError(error);
    }
    return written;
  }
}
