import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { Clock } from '../../platform/events/clock.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import type { ApprovalFlow } from './approval-flow.js';
import { type Buyer, seesPrices, seesSupplierNotes } from './purchasing.actor.js';
import type { OrderDetail, OrderInput, WaiverInput } from './purchasing.contract.js';
import { PurchasingError, refusedAsPurchasingError } from './purchasing.errors.js';
import { toOrder, toOrderDetail } from './purchasing.mapper.js';
import { pageOf } from './purchasing.paging.js';
import {
  lineAmountAllowed,
  ORDER_STEPS,
  type OrderStep,
  supplierRefusal,
} from './purchasing.rules.js';
import type { purchaseOrders } from './purchasing.schema.js';
import type { OrderRepository, OrderRow } from './order.repository.js';
import type { SupplierRepository } from './supplier.repository.js';
import type { SupplierStatus } from './vocabulary.js';
import type { MaterialHold } from './material-hold.js';
import type { RequisitionClosing } from './requisition-closing.js';

export type OrderFlow = ApprovalFlow<OrderRow, Partial<typeof purchaseOrders.$inferInsert>>;

const DONE: Readonly<Record<OrderStep, string>> = {
  submit: 'submitted',
  approve: 'approved',
  return: 'returned',
  issue: 'issued',
  cancel: 'cancelled',
  close: 'closed',
};

const REFUSALS = {
  not_approved: 'supplierNotApproved',
  suspended: 'supplierSuspended',
  licence_expired: 'supplierLicenceExpired',
} as const;

export class OrderService {
  constructor(
    private readonly repository: OrderRepository,
    private readonly suppliers: SupplierRepository,
    private readonly flow: OrderFlow,
    private readonly numbering: NumberingService,
    private readonly clock: Clock,
    private readonly hold: MaterialHold,
    private readonly closing: RequisitionClosing,
  ) {}

  async list(
    tx: TenantTransaction,
    buyer: Buyer,
    limit: number,
    after: InstantPosition | undefined,
  ) {
    const { rows, next } = pageOf(await this.repository.list(tx, limit + 1, after), limit);
    const gates = await this.repository.gates(
      tx,
      rows.map((row) => row.id),
    );
    const approvals = await this.hold.approvals(tx, buyer, gates);
    const of = (id: string) => gates.filter((gate) => gate.orderId === id);
    return { data: rows.map((row) => toOrder(row, of(row.id), approvals)), next };
  }

  async get(tx: TenantTransaction, buyer: Buyer, id: string): Promise<OrderDetail> {
    return this.detail(tx, buyer, await this.flow.current(tx, id));
  }

  async create(tx: TenantTransaction, buyer: Buyer, input: OrderInput): Promise<OrderDetail> {
    const { principal, projectId } = buyer;
    await this.requireSupplier(tx, input.supplierId);
    const { formatted: ref } = await this.numbering.allocateNumber(tx, {
      projectId,
      series: 'PO',
    });
    const { lines, ...header } = input;
    const row = await refusedAsPurchasingError(() =>
      this.repository.insert(tx, {
        ...header,
        tenantId: principal.tenantId,
        projectId,
        ownerOrgId: principal.orgId,
        ref,
        createdBy: principal.userId,
        updatedBy: principal.userId,
        preparedBy: principal.userId,
      }),
    );
    await this.writeLines(tx, buyer, row, lines);
    await this.flow.record(tx, buyer, row, 'created');
    return this.detail(tx, buyer, row);
  }

  async change(
    tx: TenantTransaction,
    buyer: Buyer,
    id: string,
    expected: number,
    input: OrderInput,
  ): Promise<OrderDetail> {
    const row = await this.flow.current(tx, id, expected);
    if (row.status !== 'draft') throw new PurchasingError('state');
    await this.requireSupplier(tx, input.supplierId);
    const { lines, ...header } = input;
    const { userId } = buyer.principal;
    const changed = await this.flow.write(tx, buyer, row, 'changed', {
      ...header,
      preparedBy: userId,
      updatedBy: userId,
      updatedAt: this.clock.now(),
    });
    await this.writeLines(tx, buyer, changed, lines);
    return this.detail(tx, buyer, changed);
  }

  /** PU-9: the approver, never an author, lets one line pass without an approved material. */
  async waiveMaterial(
    tx: TenantTransaction,
    buyer: Buyer,
    at: { readonly id: string; readonly expected: number },
    waiver: WaiverInput,
  ): Promise<OrderDetail> {
    const order = await this.flow.current(tx, at.id, at.expected);
    return this.detail(tx, buyer, await this.hold.waive(tx, buyer, order, waiver));
  }

  async take(
    tx: TenantTransaction,
    buyer: Buyer,
    step: OrderStep,
    at: { readonly id: string; readonly expected: number; readonly reason?: string },
  ): Promise<OrderDetail> {
    const row = await this.flow.take(
      tx,
      buyer,
      { ...at, step: ORDER_STEPS[step], done: DONE[step] },
      async (current) => {
        if (step !== 'issue') return undefined;
        await this.requireAllowedSupplier(tx, current);
        await this.hold.requireCleared(tx, buyer, current.id);
        return { issuedAt: this.clock.now() };
      },
    );
    if (step === 'issue') await this.closing.afterIssue(tx, buyer, row.id);
    if (step === 'cancel') await this.closing.afterCancel(tx, buyer, row.id);
    return this.detail(tx, buyer, row);
  }

  private async requireSupplier(tx: TenantTransaction, id: string): Promise<void> {
    if ((await this.suppliers.find(tx, id)) === undefined) throw new PurchasingError('reference');
  }

  /** R-21: the supplier is judged on the day the order goes out, by the calendar of Dubai. */
  private async requireAllowedSupplier(tx: TenantTransaction, order: OrderRow): Promise<void> {
    const supplier = await this.suppliers.hold(tx, order.supplierId);
    if (supplier === undefined) throw new PurchasingError('reference');
    const refusal = supplierRefusal(
      { ...supplier, status: supplier.status as SupplierStatus },
      dubaiDateOf(this.clock.now()),
    );
    if (refusal !== null) throw new PurchasingError(REFUSALS[refusal]);
  }

  private async writeLines(
    tx: TenantTransaction,
    buyer: Buyer,
    header: OrderRow,
    lines: OrderInput['lines'],
  ): Promise<void> {
    await this.hold.requireOwnMaterials(tx, buyer, lines);
    const { tenantId, projectId, ownerOrgId, id: orderId } = header;
    if (lines.some((line) => !lineAmountAllowed(line.quantity, line.unitPriceMinor))) {
      throw new PurchasingError('amount');
    }
    await refusedAsPurchasingError(() =>
      this.repository.replaceLines(
        tx,
        orderId,
        lines.map((line, index) => ({
          ...line,
          tenantId,
          projectId,
          ownerOrgId,
          orderId,
          lineNo: index + 1,
        })),
      ),
    );
  }

  private async detail(tx: TenantTransaction, buyer: Buyer, row: OrderRow): Promise<OrderDetail> {
    const lines = await this.repository.lines(tx, row.id);
    const supplier = seesSupplierNotes(buyer)
      ? await this.suppliers.find(tx, row.supplierId)
      : undefined;
    return toOrderDetail(row, lines, {
      priced: seesPrices(buyer),
      approvals: await this.hold.approvals(tx, buyer, lines),
      waivers: await this.repository.waivers(tx, row.id),
      supplierNote: supplier?.approvalNote ?? null,
    });
  }
}
