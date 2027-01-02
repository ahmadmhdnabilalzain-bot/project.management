import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import type { Clock } from '../../platform/events/clock.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { ApprovalFlow } from './approval-flow.js';
import type { Buyer } from './purchasing.actor.js';
import { PurchasingError, refusedAsPurchasingError } from './purchasing.errors.js';
import { REQUISITION_STEPS, type RequisitionStep } from './purchasing.rules.js';
import { pageOf } from './purchasing.paging.js';
import type { RequisitionDetail, RequisitionInput } from './purchasing.contract.js';
import { toRequisition, toRequisitionDetail } from './purchasing.mapper.js';
import type { RequisitionRepository, RequisitionRow } from './requisition.repository.js';
import type { purchaseRequisitions } from './purchasing.schema.js';

export type RequisitionFlow = ApprovalFlow<
  RequisitionRow,
  Partial<typeof purchaseRequisitions.$inferInsert>
>;

const DONE: Readonly<Record<RequisitionStep, string>> = {
  submit: 'submitted',
  approve: 'approved',
  return: 'returned',
  cancel: 'cancelled',
  close: 'closed',
};

export class RequisitionService {
  constructor(
    private readonly repository: RequisitionRepository,
    private readonly flow: RequisitionFlow,
    private readonly numbering: NumberingService,
    private readonly clock: Clock,
  ) {}

  async list(tx: TenantTransaction, limit: number, after: InstantPosition | undefined) {
    const { rows, next } = pageOf(await this.repository.list(tx, limit + 1, after), limit);
    return { data: rows.map(toRequisition), next };
  }

  async get(tx: TenantTransaction, id: string): Promise<RequisitionDetail> {
    return this.detail(tx, await this.flow.current(tx, id));
  }

  async create(
    tx: TenantTransaction,
    buyer: Buyer,
    input: RequisitionInput,
  ): Promise<RequisitionDetail> {
    const { principal, projectId } = buyer;
    const { formatted: ref } = await this.numbering.allocateNumber(tx, {
      projectId,
      series: 'MR',
    });
    const row = await this.repository.insert(tx, {
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId: principal.orgId,
      ref,
      neededBy: input.neededBy,
      purpose: input.purpose,
      createdBy: principal.userId,
      updatedBy: principal.userId,
      preparedBy: principal.userId,
    });
    await this.writeLines(tx, row, input);
    await this.flow.record(tx, buyer, row, 'created');
    return this.detail(tx, row);
  }

  async change(
    tx: TenantTransaction,
    buyer: Buyer,
    id: string,
    expected: number,
    input: RequisitionInput,
  ): Promise<RequisitionDetail> {
    const row = await this.flow.current(tx, id, expected);
    if (row.status !== 'draft') throw new PurchasingError('state');
    const { userId } = buyer.principal;
    const changed = await this.flow.write(tx, buyer, row, 'changed', {
      neededBy: input.neededBy,
      purpose: input.purpose,
      preparedBy: userId,
      updatedBy: userId,
      updatedAt: this.clock.now(),
    });
    await this.writeLines(tx, changed, input);
    return this.detail(tx, changed);
  }

  async take(
    tx: TenantTransaction,
    buyer: Buyer,
    step: RequisitionStep,
    at: { readonly id: string; readonly expected: number; readonly reason?: string },
  ): Promise<RequisitionDetail> {
    const row = await this.flow.take(
      tx,
      buyer,
      { ...at, step: REQUISITION_STEPS[step], done: DONE[step] },
      () => Promise.resolve(step === 'close' ? { closedHow: 'by_hand' } : undefined),
    );
    return this.detail(tx, row);
  }

  private async writeLines(
    tx: TenantTransaction,
    header: RequisitionRow,
    input: RequisitionInput,
  ): Promise<void> {
    const { tenantId, projectId, ownerOrgId, id: requisitionId } = header;
    await refusedAsPurchasingError(() =>
      this.repository.replaceLines(
        tx,
        requisitionId,
        input.lines.map((line, index) => ({
          ...line,
          tenantId,
          projectId,
          ownerOrgId,
          requisitionId,
          lineNo: index + 1,
        })),
      ),
    );
  }

  private async detail(tx: TenantTransaction, row: RequisitionRow): Promise<RequisitionDetail> {
    return toRequisitionDetail(row, await this.repository.lines(tx, row.id));
  }
}
