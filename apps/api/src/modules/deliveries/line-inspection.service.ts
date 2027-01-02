/**
 * A received line and its material inspection (design §3.1): the storekeeper links the inspection,
 * and its result takes the goods into stock or quarantines them.
 */
import {
  deliveryLineQuarantinedV1,
  type DeliveryLineState,
  type DisposeLineRequest,
  type InspectionChoiceList,
  type LinkInspectionRequest,
} from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Outbox } from '../../platform/events/outbox.js';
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
  readonly clock: Clock;
  readonly outbox: Pick<Outbox, 'emit'>;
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

const isOf = (
  inspection: MaterialInspectionFact,
  row: DeliveryRow,
  line: DeliveryLineRow,
): boolean => inspection.ownerOrgId === row.ownerOrgId && covers(inspection, line);

/** Goods that failed once are not cleared by an inspection raised before they failed. */
const mayDecide = (inspection: MaterialInspectionFact, line: DeliveryLineRow): boolean =>
  covers(inspection, line) &&
  (line.quarantinedAt === null || inspection.createdAt > line.quarantinedAt);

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
    const all = await this.deps.inspections.ownOf(tx, caller.principal, row.projectId);
    const fitting = all.filter((one) => one.result !== 'cancelled' && mayDecide(one, line));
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
    const { principal } = caller;
    const inspection = await this.deps.inspections.visible(
      tx,
      principal,
      row.projectId,
      input.inspectionId,
    );
    if (inspection?.ownerOrgId !== row.ownerOrgId) {
      throw deliveryReferenceInvalid('inspectionId');
    }
    const taken = await this.deps.repository.linkedInspections(tx, [inspection.id]);
    const elsewhere = (taken.get(inspection.id) ?? line.id) !== line.id;
    if (inspection.result === 'cancelled' || elsewhere || !mayDecide(inspection, line)) {
      throw inspectionDoesNotCover();
    }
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
    // The request may have been edited since it was linked: a draft's material can still change.
    const inspection = await this.deps.inspections.find(tx, projectId, inspectionId);
    if (!decision.approved || (inspection !== null && isOf(inspection, row, line))) {
      await this.apply(tx, row, line, decision.approved, decision.actor);
    } else {
      await this.release(tx, row, line, decision.actor);
    }
    await this.deps.deliveries.touch(tx, decision.actor.userId, row);
  }

  /** Unlinks an inspection that no longer is of these goods: its result says nothing of them. */
  private async release(
    tx: TenantTransaction,
    row: DeliveryRow,
    line: DeliveryLineRow,
    actor: Actor,
  ): Promise<void> {
    await this.deps.repository.updateLine(tx, line.id, {
      inspectionId: null,
      state: line.quarantinedAt === null ? 'received' : 'quarantined',
    });
    await this.audit(tx, actor, row.id, 'delivery.line_released', { lineId: line.id });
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
    await this.deps.repository.updateLine(tx, line.id, {
      state,
      ...(approved ? {} : { quarantinedAt: this.deps.clock.now() }),
    });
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
    if (!approved) await this.tellQuarantined(tx, row, line.id, actor);
  }

  private async tellQuarantined(
    tx: TenantTransaction,
    row: DeliveryRow,
    lineId: string,
    actor: Actor,
  ): Promise<void> {
    await this.deps.outbox.emit(tx, deliveryLineQuarantinedV1, {
      aggregateId: row.id,
      // The version the delivery gets when this change is written.
      aggregateVersion: row.rowVersion + 1,
      projectId: row.projectId,
      actor: { type: 'user', id: actor.userId },
      payload: { delivery_id: row.id, line_id: lineId, owner_org_id: row.ownerOrgId },
    });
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
