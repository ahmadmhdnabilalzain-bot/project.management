/**
 * Rate analysis (design section 7): what a unit of an item is built from. Only the company that
 * owns the bill reads or writes it, and only the resulting price ever leaves.
 */
import { builtRateMinor, formatDecimal, parseDecimal, PER_UNIT_SCALE } from '@pm/boq-sheet';
import {
  BOQ_CURRENCY,
  type BoqBuildUp,
  type BoqComponent,
  type BoqItemPrice,
  type PutBoqBuildUp,
} from '@pm/contracts';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { BoqCaller } from '../boq.access.js';
import { type BoqAudit, noteBill } from '../boq.audit.js';
import type { BoqPriceService } from '../boq-price.service.js';
import {
  boqAmountTooLarge,
  boqForbidden,
  boqItemNotFound,
  boqKindMismatch,
  boqRevisionNotDraft,
} from '../boq.errors.js';
import { amountFits } from '../boq.import.js';
import * as repository from '../boq.repository.js';
import type { BoqService } from '../boq.service.js';
import * as rates from './rates.repository.js';

export interface BoqRateDependencies {
  readonly bills: BoqService;
  readonly prices: BoqPriceService;
  readonly audit: BoqAudit;
  readonly clock: Clock;
}

type Stored = NonNullable<Awaited<ReturnType<typeof rates.findBuildUp>>>;

const componentView = (part: Stored['components'][number]): BoqComponent => ({
  kind: part.kind as BoqComponent['kind'],
  name: part.name,
  unit: part.unit,
  // The column holds six decimals; the wire says no more than were typed.
  quantity: formatDecimal(perUnit(part.quantity), PER_UNIT_SCALE),
  unitCostMinor: Number(part.unitCostMinor),
  upliftBp: part.upliftBp,
});

function perUnit(text: string): bigint {
  const value = parseDecimal(text, PER_UNIT_SCALE);
  if (value === undefined) throw new Error('A component quantity cannot be read.');
  return value;
}

/** Refused when it, or the amount it gives on the item, is past what the product holds. */
function rateFor(itemQuantity: string, components: readonly BoqComponent[]): bigint {
  let rate: bigint;
  try {
    rate = builtRateMinor(
      components.map((part) => ({
        quantity: perUnit(part.quantity),
        unitCostMinor: BigInt(part.unitCostMinor),
        upliftBp: BigInt(part.upliftBp),
      })),
    );
  } catch (error) {
    if (error instanceof RangeError) throw boqAmountTooLarge();
    throw error;
  }
  if (!amountFits(itemQuantity, rate)) throw boqAmountTooLarge();
  return rate;
}

export class BoqRateService {
  constructor(private readonly deps: BoqRateDependencies) {}

  async read(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    itemId: string,
  ): Promise<BoqBuildUp> {
    const { item } = await this.open(tx, caller, billId, itemId, 'boq:view_price');
    const stored = await rates.findBuildUp(tx, itemId);
    const components = stored?.components.map(componentView) ?? [];
    return {
      itemId,
      currency: BOQ_CURRENCY,
      components,
      rateMinor: Number(rateFor(item.quantity, components)),
      rowVersion: stored?.head.rowVersion ?? null,
      isUsed: await this.deps.prices.isFromBuildUp(tx, itemId),
    };
  }

  async put(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    itemId: string,
    { components }: PutBoqBuildUp,
    expectedRowVersion: number | undefined,
  ): Promise<BoqBuildUp> {
    const { bill, item } = await this.open(tx, caller, billId, itemId, 'boq:edit_price');
    await this.expect(tx, itemId, expectedRowVersion);
    const rate = rateFor(item.quantity, components);
    let rowVersion: number | null = null;
    if (components.length === 0) {
      await rates.removeBuildUp(tx, itemId);
    } else {
      rowVersion = await rates.saveBuildUp(
        tx,
        {
          itemId,
          tenantId: bill.tenantId,
          projectId: bill.projectId,
          billId: bill.id,
          ownerOrgId: bill.ownerOrgId,
          currency: BOQ_CURRENCY,
          updatedBy: caller.principal.userId,
          updatedAt: this.deps.clock.now(),
        },
        components,
      );
    }
    // The price no longer comes from what the build-up says now.
    await this.deps.prices.forgetBuildUp(tx, itemId);
    await noteBill(this.deps.audit, tx, caller, 'boq.build_up_saved', billId, {
      itemId,
      components: components.length,
    });
    return {
      itemId,
      currency: BOQ_CURRENCY,
      components: [...components],
      rateMinor: Number(rate),
      rowVersion,
      isUsed: false,
    };
  }

  /** "Use this rate": the built-up rate becomes the price of the item. */
  async apply(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    itemId: string,
    expectedRowVersion: number,
  ): Promise<BoqItemPrice> {
    const { bill, item } = await this.open(tx, caller, billId, itemId, 'boq:edit_price');
    const stored = await this.expect(tx, itemId, expectedRowVersion);
    if (stored === undefined) throw boqItemNotFound();
    const rate = rateFor(item.quantity, stored.components.map(componentView));
    return this.deps.prices.useBuiltRate(tx, caller, bill, item, rate);
  }

  private async expect(tx: TenantTransaction, itemId: string, version: number | undefined) {
    const stored = await rates.findBuildUp(tx, itemId);
    const current = stored?.head.rowVersion;
    if (current !== version) throw new StaleVersionError(version ?? 0, current ?? 0);
    return stored;
  }

  /** The bill of the caller's own company and one of its measured items; draft to write. */
  private async open(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    itemId: string,
    permission: 'boq:view_price' | 'boq:edit_price',
  ) {
    const writes = permission === 'boq:edit_price';
    const { bill, revision } = await this.deps.bills.read(tx, caller, billId, permission, {
      lock: writes,
    });
    if (bill.ownerOrgId !== caller.principal.orgId) throw boqForbidden();
    // A working price may change in review; what it is built from is of the draft.
    if (writes && revision.status !== 'draft') throw boqRevisionNotDraft();
    const item = await repository.findItem(tx, revision.id, itemId);
    if (item === undefined) throw boqItemNotFound();
    if (item.kind !== 'measured') throw boqKindMismatch();
    return { bill, item };
  }
}
