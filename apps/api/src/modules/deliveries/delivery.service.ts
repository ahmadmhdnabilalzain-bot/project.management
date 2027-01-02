/** Recording, receiving and reading deliveries (design `docs/design/deliveries-and-site-stock.md`). */
import {
  type CancelDeliveryRequest,
  type CreateDeliveryRequest,
  type Delivery,
  type DeliveryChoices,
  type DeliverySummary,
  type ListDeliveriesQuery,
  type PutDeliveryRequest,
  type ReceiveDeliveryRequest,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { ApprovedMaterialSource } from '../../platform/materials/approved-materials.js';
import type { MaterialInspectionSource } from '../../platform/materials/material-inspections.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import { companyNames, projectNodes } from '../../platform/project-tree/names.js';
import { type DeliveryCaller, deliveryScope, may, mayChange } from './delivery.access.js';
import {
  deliveryForbidden,
  deliveryLinesMismatch,
  deliveryNoteRequired,
  deliveryNotExpected,
  deliveryNotFound,
} from './delivery.errors.js';
import { deliveryView } from './delivery.read.js';
import { assertInput } from './delivery.input.js';
import {
  DELIVERY_RECORD_TYPE,
  type DeliveryRepository,
  type DeliveryRow,
} from './delivery.repository.js';
import { headerOf, keptLinks, linesOf, summaryOf } from './delivery.views.js';
import type { StockKeeper } from './stock-keeper.js';

/** The number series of a delivery note, `DEL-<project code>-<seq>` (design §2.1). */
export const DELIVERY_SERIES = 'DEL';

export interface DeliveryDependencies {
  readonly repository: DeliveryRepository;
  /** Keeps the balance of each approved material that is received. */
  readonly keeper: Pick<StockKeeper, 'balanceOf'>;
  readonly inspections: Pick<MaterialInspectionSource, 'visible'>;
  /** Who may name which approved material is one rule, of the module that knows them (DR-3). */
  readonly materials: ApprovedMaterialSource;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface DeliveryChange {
  readonly id: string;
  readonly expectedRowVersion: number;
}

export class DeliveryService {
  constructor(private readonly deps: DeliveryDependencies) {}

  assertMayCreate(caller: DeliveryCaller): void {
    if (!may(caller, 'delivery:create')) throw deliveryForbidden();
  }

  async get(tx: TenantTransaction, caller: DeliveryCaller, id: string): Promise<Delivery> {
    return deliveryView(this.deps, tx, caller, await this.found(tx, caller, id), this.today());
  }

  async list(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    query: Pick<ListDeliveriesQuery, 'status' | 'late'> & {
      readonly after?: InstantPosition | undefined;
    },
    limit: number,
  ): Promise<{ items: DeliverySummary[]; next: InstantPosition | null }> {
    const today = this.today();
    const rows = await this.deps.repository.list(
      tx,
      caller.projectId,
      deliveryScope(caller.principal),
      {
        status: query.status,
        after: query.after,
        ...(query.late === true ? { lateBefore: today } : {}),
        ...(query.late === false ? { notLateFrom: today } : {}),
      },
      limit + 1,
    );
    const shown = rows.slice(0, limit);
    const counts = await this.deps.repository.lineCounts(
      tx,
      shown.map(({ row }) => row.id),
    );
    const nameOf = await companyNames(
      tx,
      shown.map(({ row }) => row.holderOrgId),
    );
    const items = shown.map(({ row }) =>
      summaryOf(row, nameOf(row.holderOrgId).nameEn, counts.get(row.id), today),
    );
    const last = shown.at(-1);
    const next = rows.length > limit && last ? { at: last.at, id: last.row.id } : null;
    return { items, next };
  }

  async choices(tx: TenantTransaction, caller: DeliveryCaller): Promise<DeliveryChoices> {
    const mayCreate = may(caller, 'delivery:create');
    if (!mayCreate && !may(caller, 'delivery:edit')) {
      return { mayCreate, workPackages: [], holders: [], materialSubmittals: [] };
    }
    const { workPackages } = await projectNodes(tx, caller.projectId);
    const holderIds = await this.deps.repository.recordOnlyHolders(
      tx,
      caller.projectId,
      caller.principal.orgId,
    );
    const nameOf = await companyNames(tx, holderIds);
    return {
      mayCreate,
      workPackages: workPackages.filter((one) => one.isNamable).map((one) => one.node),
      holders: holderIds.map((orgId) => ({ orgId, ...nameOf(orgId) })),
      materialSubmittals: (
        await this.deps.materials.pickable(tx, caller.principal, caller.projectId)
      ).map(({ id, ref, titleEn, titleAr }) => ({ id, ref, titleEn, titleAr })),
    };
  }

  async create(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    input: CreateDeliveryRequest,
  ): Promise<string> {
    this.assertMayCreate(caller);
    const holderOrgId = await assertInput(this.deps, tx, caller, input);
    const { principal, projectId } = caller;
    const { formatted: ref } = await this.deps.numbering.allocateNumber(tx, {
      projectId,
      series: DELIVERY_SERIES,
    });
    const id = randomUUID();
    const at = this.deps.clock.now();
    await this.deps.repository.insert(tx, {
      ...headerOf(input),
      id,
      tenantId: principal.tenantId,
      projectId,
      ref,
      ownerOrgId: principal.orgId,
      holderOrgId,
      createdBy: principal.userId,
      updatedBy: principal.userId,
      createdAt: at,
      updatedAt: at,
    });
    await this.deps.repository.replaceLines(tx, id, linesOf(caller, id, input.lines));
    await this.audit(tx, caller, id, 'delivery.created', { ref });
    return id;
  }

  async replace(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    change: DeliveryChange,
    input: PutDeliveryRequest,
  ): Promise<void> {
    const row = await this.expected(tx, caller, change);
    const holderOrgId = await assertInput(this.deps, tx, caller, input);
    await this.touch(tx, caller.principal.userId, row, { ...headerOf(input), holderOrgId });
    const lines = keptLinks(input.lines, await this.deps.repository.lines(tx, row.id));
    await this.deps.repository.replaceLines(tx, row.id, linesOf(caller, row.id, lines));
    await this.audit(tx, caller, row.id, 'delivery.edited', {});
  }

  async receive(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    change: DeliveryChange,
    input: ReceiveDeliveryRequest,
  ): Promise<void> {
    const row = await this.expected(tx, caller, change);
    this.deps.moneyGuard.checkAll({
      deliveryNoteNo: input.deliveryNoteNo,
      ...Object.fromEntries(input.lines.map((line, n) => [`lines.${n}.batchNo`, line.batchNo])),
    });
    const lines = await this.deps.repository.lines(tx, row.id);
    const received = new Map(input.lines.map((line) => [line.lineId, line]));
    const isWhole =
      received.size === input.lines.length &&
      received.size === lines.length &&
      lines.every((line) => received.has(line.id));
    if (!isWhole) throw deliveryLinesMismatch();
    if (!(await this.deps.repository.hasCleanFile(tx, row.id))) throw deliveryNoteRequired();
    for (const line of lines) {
      const arrived = received.get(line.id);
      if (arrived === undefined) throw deliveryLinesMismatch();
      // The unit is checked now, while the storekeeper can still act on a refusal.
      await this.deps.keeper.balanceOf(tx, row, line);
      await this.deps.repository.updateLine(tx, line.id, {
        receivedQty: arrived.receivedQty,
        batchNo: arrived.batchNo ?? null,
        state: 'received',
      });
    }
    await this.touch(tx, caller.principal.userId, row, {
      status: 'received',
      receivedOn: this.today(),
      ...(input.deliveryNoteNo === undefined ? {} : { deliveryNoteNo: input.deliveryNoteNo }),
    });
    await this.audit(tx, caller, row.id, 'delivery.received', {});
  }

  async cancel(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    change: DeliveryChange,
    input: CancelDeliveryRequest,
  ): Promise<void> {
    const row = await this.expected(tx, caller, change);
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    for (const line of await this.deps.repository.lines(tx, row.id)) {
      await this.deps.repository.updateLine(tx, line.id, { state: 'cancelled' });
    }
    await this.touch(tx, caller.principal.userId, row, {
      status: 'cancelled',
      cancelReason: input.reason,
    });
    await this.audit(tx, caller, row.id, 'delivery.cancelled', {});
  }

  /**
   * A delivery whose lines the caller may act on, locked: theirs, and received. With a version,
   * it must be the one they read.
   */
  async changeable(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    id: string,
    at?: Pick<DeliveryChange, 'expectedRowVersion'>,
  ): Promise<DeliveryRow> {
    const row = await this.found(tx, caller, id, { lock: true });
    if (!mayChange(caller, row.ownerOrgId)) throw deliveryForbidden();
    if (at !== undefined) assertRowVersionMatches(at.expectedRowVersion, row.rowVersion);
    return row;
  }

  /** Marks a delivery changed, so that a screen that read it earlier cannot write over it. */
  touch(
    tx: TenantTransaction,
    userId: string,
    row: DeliveryRow,
    changes: Parameters<DeliveryRepository['update']>[2] = {},
  ): Promise<void> {
    return this.deps.repository.update(tx, row.id, {
      ...changes,
      rowVersion: row.rowVersion + 1,
      updatedBy: userId,
      updatedAt: this.deps.clock.now(),
    });
  }

  private today(): string {
    return dubaiDateOf(this.deps.clock.now());
  }

  private async found(
    tx: TenantTransaction,
    { principal, projectId }: DeliveryCaller,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<DeliveryRow> {
    const scope = deliveryScope(principal);
    const row = await this.deps.repository.find(tx, projectId, id, scope, options);
    if (row === null) throw deliveryNotFound();
    return row;
  }

  /** The delivery, locked, that the caller may change, at the version they read. */
  private async expected(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    { id, expectedRowVersion }: DeliveryChange,
  ): Promise<DeliveryRow> {
    const row = await this.found(tx, caller, id, { lock: true });
    if (!mayChange(caller, row.ownerOrgId)) throw deliveryForbidden();
    assertRowVersionMatches(expectedRowVersion, row.rowVersion);
    if (row.status !== 'expected') throw deliveryNotExpected();
    return row;
  }

  private audit(
    tx: TenantTransaction,
    { principal }: DeliveryCaller,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: DELIVERY_RECORD_TYPE,
      recordId: id,
      after,
    });
  }
}
