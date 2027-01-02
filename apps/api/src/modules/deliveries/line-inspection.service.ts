/**
 * A received line and its material inspection (design §3.1): the storekeeper links the inspection,
 * and its result takes the goods into stock or quarantines them.
 */
import type {
  DeliveryLineState,
  DisposeLineRequest,
  InspectionChoiceList,
  LinkInspectionRequest,
} from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type {
  MaterialDecision,
  MaterialInspectionFact,
  MaterialInspectionSource,
} from '../../platform/materials/material-inspections.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { DeliveryCaller } from './delivery.access.js';
import {
  deliveryReferenceInvalid,
  inspectionDoesNotCover,
  lineNotQuarantined,
  lineNotReceived,
} from './delivery.errors.js';
import {
  DELIVERY_RECORD_TYPE,
  type DeliveryLineRow,
  type DeliveryRepository,
  type DeliveryRow,
} from './delivery.repository.js';
import type { DeliveryChange, DeliveryService } from './delivery.service.js';
import type { StockKeeper } from './stock-keeper.js';

export interface LineInspectionDependencies {
  readonly deliveries: Pick<DeliveryService, 'changeable' | 'touch'>;
  readonly repository: DeliveryRepository;
  readonly inspections: MaterialInspectionSource;
  readonly keeper: StockKeeper;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

interface LineChange extends DeliveryChange {
  readonly lineId: string;
}

type Actor = MaterialDecision['actor'];

const unitOf = (uom: string): string => uom.trim().toLowerCase();

/** The same material, unit and quantity: one result then stands for the whole line (DR-9). */
const covers = (inspection: MaterialInspectionFact, line: DeliveryLineRow): boolean =>
  inspection.materialSubmittalId === line.materialSubmittalId &&
  unitOf(inspection.uom) === unitOf(line.uom) &&
  inspection.quantity === line.receivedQty;

export class LineInspectionService {
  constructor(private readonly deps: LineInspectionDependencies) {}

  async choices(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    deliveryId: string,
    lineId: string,
  ): Promise<InspectionChoiceList> {
    const row = await this.deps.deliveries.changeable(tx, caller, deliveryId);
    const line = await this.line(tx, row, lineId);
    await this.assertInspectable(tx, row, line);
    const all = await this.deps.inspections.ofCompany(tx, row.projectId, row.ownerOrgId);
    const fitting = all.filter((one) => one.result !== 'cancelled' && covers(one, line));
    const taken = await this.deps.repository.linkedInspections(
      tx,
      fitting.map((one) => one.id),
    );
    return {
      items: fitting
        .filter((one) => !taken.has(one.id))
        .map(({ id, ref, result }) => ({ id, ref, result })),
    };
  }

  async link(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    change: LineChange,
    input: LinkInspectionRequest,
  ): Promise<void> {
    const row = await this.deps.deliveries.changeable(tx, caller, change.id, change);
    const line = await this.line(tx, row, change.lineId);
    await this.assertInspectable(tx, row, line);
    const inspection = await this.deps.inspections.find(tx, row.projectId, input.inspectionId);
    if (inspection?.ownerOrgId !== row.ownerOrgId) {
      throw deliveryReferenceInvalid('inspectionId');
    }
    const taken = await this.deps.repository.linkedInspections(tx, [inspection.id]);
    const elsewhere = (taken.get(inspection.id) ?? line.id) !== line.id;
    if (inspection.result === 'cancelled' || elsewhere || !covers(inspection, line)) {
      throw inspectionDoesNotCover();
    }
    const { principal } = caller;
    const actor = { userId: principal.userId, organisationId: principal.orgId };
    await this.deps.repository.updateLine(tx, line.id, {
      inspectionId: inspection.id,
      state: 'awaiting_inspection',
    });
    await this.audit(tx, actor, row.id, 'delivery.line_linked', { lineId: line.id });
    // A result given before the link counts at once.
    if (inspection.result !== 'open') {
      await this.apply(tx, row, line, inspection.result === 'approved', actor);
    }
    await this.deps.deliveries.touch(tx, actor.userId, row);
  }

  async dispose(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    change: LineChange,
    input: DisposeLineRequest,
  ): Promise<void> {
    const row = await this.deps.deliveries.changeable(tx, caller, change.id, change);
    const line = await this.line(tx, row, change.lineId);
    if (line.state !== 'quarantined') throw lineNotQuarantined();
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    await this.deps.repository.updateLine(tx, line.id, {
      state: input.disposition,
      disposition: input.disposition,
      dispositionReason: input.reason,
    });
    const { principal } = caller;
    const actor = { userId: principal.userId, organisationId: principal.orgId };
    await this.audit(tx, actor, row.id, 'delivery.line_disposed', { lineId: line.id });
    await this.deps.deliveries.touch(tx, actor.userId, row);
  }

  /** The inspection was decided. Nothing happens for one that no delivery line waits for. */
  async decided(tx: TenantTransaction, decision: MaterialDecision): Promise<void> {
    const { repository } = this.deps;
    const { projectId, inspectionId } = decision;
    const found = await repository.lineOfInspection(tx, projectId, inspectionId);
    if (found === null) return;
    // The delivery first, then its line, as every other write takes them.
    const row = await repository.find(tx, projectId, found.deliveryId, null, { lock: true });
    if (row === null) return;
    const line = await this.line(tx, row, found.id);
    if (line.inspectionId !== inspectionId || line.state !== 'awaiting_inspection') return;
    await this.apply(tx, row, line, decision.approved, decision.actor);
    await this.deps.deliveries.touch(tx, decision.actor.userId, row);
  }

  private async apply(
    tx: TenantTransaction,
    row: DeliveryRow,
    line: DeliveryLineRow,
    approved: boolean,
    actor: Actor,
  ): Promise<void> {
    const balance = await this.deps.keeper.balanceOf(tx, row, line);
    const state: DeliveryLineState = !approved
      ? 'quarantined'
      : balance === null
        ? 'inspected_unlinked'
        : 'accepted';
    await this.deps.repository.updateLine(tx, line.id, { state });
    if (state === 'accepted' && balance !== null && line.receivedQty !== null) {
      await this.deps.keeper.move(tx, balance, {
        type: 'receipt',
        delta: line.receivedQty,
        deliveryLineId: line.id,
        actor,
      });
    }
    const action = approved ? 'delivery.line_accepted' : 'delivery.line_quarantined';
    await this.audit(tx, actor, row.id, action, { lineId: line.id });
  }

  private async line(
    tx: TenantTransaction,
    row: DeliveryRow,
    lineId: string,
  ): Promise<DeliveryLineRow> {
    const line = await this.deps.repository.findLine(tx, row.id, lineId);
    if (line === null) throw deliveryReferenceInvalid('lineId');
    return line;
  }

  /** Received, or quarantined after rectification, or waiting on an inspection that was cancelled. */
  private async assertInspectable(
    tx: TenantTransaction,
    row: DeliveryRow,
    line: DeliveryLineRow,
  ): Promise<void> {
    if (line.state === 'received' || line.state === 'quarantined') return;
    if (line.state === 'awaiting_inspection' && line.inspectionId !== null) {
      const current = await this.deps.inspections.find(tx, row.projectId, line.inspectionId);
      if (current?.result === 'cancelled') return;
    }
    throw lineNotReceived();
  }

  private audit(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action,
      recordType: DELIVERY_RECORD_TYPE,
      recordId: id,
      after,
    });
  }
}
