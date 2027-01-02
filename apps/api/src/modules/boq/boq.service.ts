/** Bills and their items. Nothing here reads or returns a price: that is `boq-price.service.ts`. */
import { randomUUID } from 'node:crypto';
import {
  BOQ_ITEM_PAGE,
  BOQ_ITEMS_MAX,
  BOQ_LIST_MAX,
  type BoqBillDetail,
  type BoqComparison,
  type BoqBillList,
  type BoqItem,
  type BoqItemInput,
  type BoqItemList,
  type CreateBoqBill,
} from '@pm/contracts';
import { eq } from 'drizzle-orm';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import type { BoqAccess, BoqCaller } from './boq.access.js';
import { type BoqAudit, noteBill } from './boq.audit.js';
import {
  boqAmountTooLarge,
  boqContractInvalid,
  boqFull,
  boqItemNotFound,
  boqItemNoTaken,
  boqKindMismatch,
  boqNotFound,
  boqForbidden,
  boqRevisionNotDraft,
} from './boq.errors.js';
import { amountFits, sameQuantity } from './boq.import.js';
import * as repository from './boq.repository.js';
import { actionsOf, itemView, PRICEABLE, summaryOf } from './boq.views.js';
import type { LastBoqReturn, OpenBoqStep } from './review/boq-open-step.js';
import { compareItems } from './review/boq-compare.js';
import {
  boqBill,
  boqItem,
  boqItemPrice,
  boqRevision,
  BOQ_RECORD_TYPE,
} from './persistence/schema.js';
import { removeBuildUp } from './rates/rates.repository.js';

export interface BoqDependencies {
  readonly access: Pick<BoqAccess, 'require' | 'may'>;
  readonly grants: RecordGrantService;
  readonly audit: BoqAudit;
  readonly openStep: OpenBoqStep;
  readonly lastReturn: LastBoqReturn;
}

export class BoqService {
  constructor(private readonly deps: BoqDependencies) {}

  async list(tx: TenantTransaction, caller: BoqCaller): Promise<BoqBillList> {
    await this.deps.access.require(tx, caller, 'boq:view');
    // One more than the list holds, to say when it is cut.
    const bills = await repository.listBills(tx, caller.projectId, BOQ_LIST_MAX + 1);
    const shown = bills.slice(0, BOQ_LIST_MAX);
    const revisions = await repository.revisionsOf(
      tx,
      shown.map((bill) => bill.id),
    );
    // In rising order of number, so the last of a bill stays.
    const latest = new Map(revisions.map((revision) => [revision.billId, revision]));
    const counts = await repository.itemCounts(
      tx,
      [...latest.values()].map((revision) => revision.id),
    );
    return {
      items: shown.flatMap((bill) => {
        const revision = latest.get(bill.id);
        if (revision === undefined) return [];
        return [summaryOf({ bill, revision }, counts.get(revision.id) ?? 0)];
      }),
      truncated: bills.length > BOQ_LIST_MAX,
      canCreate: this.deps.access.may(caller, 'boq:create'),
    };
  }

  async get(tx: TenantTransaction, caller: BoqCaller, billId: string): Promise<BoqBillDetail> {
    const found = await this.read(tx, caller, billId, 'boq:view');
    const sections = await repository.sectionsOf(tx, found.revision.id);
    const { items } = await repository.endOfBill(tx, found.revision.id);
    return {
      ...summaryOf(found, items),
      sections: sections.map(({ id, parentId, code, title }) => ({ id, parentId, code, title })),
      actions: actionsOf(this.deps.access, caller, found),
      openStep: await this.openStepOf(tx, caller, found),
      returned: await this.returnOf(tx, caller, found),
    };
  }

  /**
   * The company of the bill and the author read the reason. Anybody else reads it only if they may
   * read prices, so that the consultant never reads what an employer wrote.
   */
  private async returnOf(
    tx: TenantTransaction,
    caller: BoqCaller,
    { bill, revision }: repository.BillWithRevision,
  ): Promise<BoqBillDetail['returned']> {
    // Once it is sent again the reason is history.
    if (revision.status !== 'returned' && revision.status !== 'draft') return null;
    const instanceId = await repository.lastInstanceOf(tx, bill.id);
    const back = instanceId === null ? null : await this.deps.lastReturn(tx, instanceId);
    if (back === null) return null;
    const { orgId } = caller.principal;
    const reads =
      orgId === bill.ownerOrgId ||
      orgId === back.organisationId ||
      this.deps.access.may(caller, 'boq:view_price');
    return { outcome: back.outcome, by: back.by, reason: reads ? back.reason : null };
  }

  private async openStepOf(
    tx: TenantTransaction,
    caller: BoqCaller,
    { revision }: repository.BillWithRevision,
  ): Promise<BoqBillDetail['openStep']> {
    const instanceId = revision.status === 'submitted' ? revision.workflowInstanceId : null;
    return instanceId === null ? null : this.deps.openStep(tx, instanceId, caller.principal);
  }

  /** The last two revisions that row security gives the caller. */
  async compare(tx: TenantTransaction, caller: BoqCaller, billId: string): Promise<BoqComparison> {
    const { revision } = await this.read(tx, caller, billId, 'boq:view');
    const [previous] = (await repository.revisionsOf(tx, [billId]))
      .filter((one) => one.revisionNo < revision.revisionNo)
      .slice(-1);
    const to = revision.revisionNo;
    if (previous === undefined) return { fromRevisionNo: null, toRevisionNo: to, changes: [] };
    const changes = compareItems(
      await repository.allItems(tx, previous.id),
      await repository.allItems(tx, revision.id),
    );
    return { fromRevisionNo: previous.revisionNo, toRevisionNo: to, changes };
  }

  async create(
    tx: TenantTransaction,
    caller: BoqCaller,
    input: CreateBoqBill,
  ): Promise<BoqBillDetail> {
    await this.deps.access.require(tx, caller, 'boq:create');
    const { contractId } = input;
    if (
      contractId !== undefined &&
      !(await repository.isPartyTo(tx, contractId, caller.participantId))
    ) {
      throw boqContractInvalid();
    }
    const id = randomUUID();
    const { tenantId, orgId, userId } = caller.principal;
    const scope = { tenantId, projectId: caller.projectId };
    // Without `returning`: the row is not readable until its originator grant exists.
    await tx.insert(boqBill).values({
      id,
      ...scope,
      ownerOrgId: orgId,
      contractId: contractId ?? null,
      title: input.title,
      createdBy: userId,
    });
    await this.deps.grants.grant(
      tx,
      { userId },
      { recordType: BOQ_RECORD_TYPE, recordId: id, orgId, grantRole: 'originator' },
    );
    await tx.insert(boqRevision).values({ id: randomUUID(), ...scope, billId: id, revisionNo: 1 });
    await noteBill(this.deps.audit, tx, caller, 'boq.created', id);
    return this.get(tx, caller, id);
  }

  async items(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    after: number,
  ): Promise<BoqItemList> {
    const { revision } = await this.read(tx, caller, billId, 'boq:view');
    const rows = await repository.itemsAfter(tx, revision.id, after, BOQ_ITEM_PAGE + 1);
    const page = rows.slice(0, BOQ_ITEM_PAGE);
    return {
      items: page.map(itemView),
      nextAfter: rows.length > BOQ_ITEM_PAGE ? (page.at(-1)?.sortNo ?? null) : null,
    };
  }

  async addItem(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    input: BoqItemInput,
  ): Promise<BoqItem> {
    const { revision } = await this.read(tx, caller, billId, 'boq:edit', { lock: true });
    await this.checkItem(tx, revision.id, input);
    const { items, lastSortNo } = await repository.endOfBill(tx, revision.id);
    if (items >= BOQ_ITEMS_MAX) throw boqFull();
    const id = randomUUID();
    await repository.insertItems(tx, [
      {
        ...input,
        id,
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        billId,
        revisionId: revision.id,
        sortNo: lastSortNo + 1,
        lineageId: id,
      },
    ]);
    await noteBill(this.deps.audit, tx, caller, 'boq.item_added', billId, { itemId: id });
    return this.item(tx, revision.id, id);
  }

  async updateItem(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    itemId: string,
    input: BoqItemInput,
    expectedRowVersion: number,
  ): Promise<BoqItem> {
    const { revision } = await this.read(tx, caller, billId, 'boq:edit', { lock: true });
    const stored = await this.stored(tx, revision.id, itemId, expectedRowVersion);
    await this.checkItem(tx, revision.id, input, itemId);
    // A rate is not a sum: the price of the old kind says nothing about the new one.
    if (stored.kind !== input.kind) {
      await tx.delete(boqItemPrice).where(eq(boqItemPrice.itemId, itemId));
      await removeBuildUp(tx, itemId);
    } else {
      const [price] = await tx
        .select({ rateMinor: boqItemPrice.rateMinor })
        .from(boqItemPrice)
        .where(eq(boqItemPrice.itemId, itemId));
      if (price !== undefined && !sameQuantity(stored.quantity, input.quantity)) {
        this.requirePriceSight(caller);
      }
      if (!amountFits(input.quantity, price?.rateMinor ?? null)) throw boqAmountTooLarge();
    }
    await tx.update(boqItem).set(input).where(eq(boqItem.id, itemId));
    await noteBill(this.deps.audit, tx, caller, 'boq.item_changed', billId, { itemId });
    return this.item(tx, revision.id, itemId);
  }

  async removeItem(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    itemId: string,
    expectedRowVersion: number,
  ): Promise<void> {
    const { revision } = await this.read(tx, caller, billId, 'boq:edit', { lock: true });
    await this.stored(tx, revision.id, itemId, expectedRowVersion);
    await tx.delete(boqItem).where(eq(boqItem.id, itemId));
    await noteBill(this.deps.audit, tx, caller, 'boq.item_removed', billId, { itemId });
  }

  /**
   * The bill if it exists for the caller's company, and only then the permission: another company
   * learns nothing, not even that a role of its own would have been refused.
   */
  async read(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    permission: 'boq:view' | 'boq:edit' | 'boq:view_price' | 'boq:edit_price' | 'boq:submit',
    options?: { readonly lock: boolean },
  ): Promise<repository.BillWithRevision> {
    const found = await repository.findBill(tx, billId, options);
    if (found?.bill.projectId !== caller.projectId) throw boqNotFound();
    await this.deps.access.require(tx, caller, permission);
    // A grant lets another company read a bill, never write it.
    const writes = permission === 'boq:edit' || permission === 'boq:submit';
    if (writes && found.bill.ownerOrgId !== caller.principal.orgId) throw boqForbidden();
    if (permission === 'boq:edit' && found.revision.status !== 'draft') throw boqRevisionNotDraft();
    // A working price may change while its revision is reviewed, and not after (design section 3).
    if (permission === 'boq:edit_price' && !PRICEABLE.includes(found.revision.status)) {
      throw boqRevisionNotDraft();
    }
    return found;
  }

  /**
   * The quantity of a priced line moves its amount, and a refusal of too large an amount would tell
   * the rate: only who may see prices changes it. Asked before the amount is looked at.
   */
  requirePriceSight(caller: BoqCaller): void {
    if (!this.deps.access.may(caller, 'boq:view_price')) throw boqForbidden();
  }

  private async checkItem(
    tx: TenantTransaction,
    revisionId: string,
    input: BoqItemInput,
    itemId?: string,
  ): Promise<void> {
    if (input.kind !== 'measured' && Number(input.quantity) !== 1) throw boqKindMismatch();
    const holder = await repository.itemNumberTaken(tx, revisionId, input.itemNo);
    if (holder !== undefined && holder !== itemId) throw boqItemNoTaken();
    if (input.sectionId !== null) {
      const sections = await repository.sectionsOf(tx, revisionId);
      if (!sections.some((section) => section.id === input.sectionId)) throw boqItemNotFound();
    }
  }

  private async stored(
    tx: TenantTransaction,
    revisionId: string,
    itemId: string,
    expectedRowVersion: number,
  ): Promise<repository.StoredItem> {
    const item = await repository.findItem(tx, revisionId, itemId);
    if (item === undefined) throw boqItemNotFound();
    if (item.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, item.rowVersion);
    }
    return item;
  }

  private async item(tx: TenantTransaction, revisionId: string, itemId: string): Promise<BoqItem> {
    const item = await repository.findItem(tx, revisionId, itemId);
    if (item === undefined) throw new Error(`Item ${itemId} cannot be read back.`);
    return itemView(item);
  }
}
