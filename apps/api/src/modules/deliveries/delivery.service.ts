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
  deliveryReferenceInvalid,
} from './delivery.errors.js';
import {
  DELIVERY_RECORD_TYPE,
  type DeliveryRepository,
  type DeliveryRow,
} from './delivery.repository.js';
import { headerOf, lineView, keptLinks, linesOf, summaryOf } from './delivery.views.js';

/** The number series of a delivery note, `DEL-<project code>-<seq>` (design §2.1). */
export const DELIVERY_SERIES = 'DEL';

export interface DeliveryDependencies {
  readonly repository: DeliveryRepository;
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
    return this.view(tx, caller, await this.found(tx, caller, id));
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
      materialSubmittals: (await this.pickable(tx, caller)).map(
        ({ id, ref, titleEn, titleAr }) => ({ id, ref, titleEn, titleAr }),
      ),
    };
  }

  async create(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    input: CreateDeliveryRequest,
  ): Promise<string> {
    this.assertMayCreate(caller);
    const holderOrgId = await this.assertInput(tx, caller, input);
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
    const holderOrgId = await this.assertInput(tx, caller, input);
    await this.touch(tx, caller, row, { ...headerOf(input), holderOrgId });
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
      await this.deps.repository.updateLine(tx, line.id, {
        receivedQty: arrived.receivedQty,
        batchNo: arrived.batchNo ?? null,
        state: 'received',
      });
    }
    await this.touch(tx, caller, row, {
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
    await this.touch(tx, caller, row, { status: 'cancelled', cancelReason: input.reason });
    await this.audit(tx, caller, row.id, 'delivery.cancelled', {});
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

  private touch(
    tx: TenantTransaction,
    { principal }: DeliveryCaller,
    row: DeliveryRow,
    changes: Parameters<DeliveryRepository['update']>[2],
  ): Promise<void> {
    return this.deps.repository.update(tx, row.id, {
      ...changes,
      rowVersion: row.rowVersion + 1,
      updatedBy: principal.userId,
      updatedAt: this.deps.clock.now(),
    });
  }

  /** What is named must be the caller's to name, and no text may carry a price. */
  private async assertInput(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    input: CreateDeliveryRequest,
  ): Promise<string> {
    const { supplierName, deliveryNoteNo, poRef, holderOrgId, wbsNodeId, lines } = input;
    this.deps.moneyGuard.checkAll({
      supplierName,
      deliveryNoteNo,
      poRef,
      ...Object.fromEntries(
        lines.flatMap((line, n) => [
          [`lines.${n}.description`, line.description],
          [`lines.${n}.uom`, line.uom],
        ]),
      ),
    });
    const { workPackages } = await projectNodes(tx, caller.projectId);
    if (!workPackages.some((one) => one.isNamable && one.node.id === wbsNodeId)) {
      throw deliveryReferenceInvalid('wbsNodeId');
    }
    const named = lines.flatMap((line) => line.materialSubmittalId ?? []);
    if (named.length > 0) {
      const pickable = new Set((await this.pickable(tx, caller)).map(({ id }) => id));
      if (!named.every((id) => pickable.has(id))) {
        throw deliveryReferenceInvalid('materialSubmittalId');
      }
    }
    if (holderOrgId === undefined || holderOrgId === caller.principal.orgId) {
      return caller.principal.orgId;
    }
    const onRecord = await this.deps.repository.recordOnlyHolders(
      tx,
      caller.projectId,
      caller.principal.orgId,
    );
    if (!onRecord.includes(holderOrgId)) throw deliveryReferenceInvalid('holderOrgId');
    return holderOrgId;
  }

  private async view(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    row: DeliveryRow,
  ): Promise<Delivery> {
    const lines = await this.deps.repository.lines(tx, row.id);
    const nameOf = await companyNames(tx, [row.holderOrgId]);
    const counts = {
      lines: lines.length,
      unlinked: lines.filter((line) => line.materialSubmittalId === null).length,
    };
    const materials = new Map<string, Delivery['lines'][number]['material']>();
    for (const id of new Set(lines.flatMap((line) => line.materialSubmittalId ?? []))) {
      materials.set(id, await this.material(tx, caller, id));
    }
    return {
      ...summaryOf(row, nameOf(row.holderOrgId).nameEn, counts, this.today()),
      wbsNodeId: row.wbsNodeId,
      deliveryNoteNo: row.deliveryNoteNo,
      poRef: row.poRef,
      cancelReason: row.cancelReason,
      lines: lines.map((line) => lineView(line, materials)),
      rowVersion: row.rowVersion,
      canEdit: row.status === 'expected' && mayChange(caller, row.ownerOrgId),
    };
  }

  /** The linked submittal, or "restricted" for a reader who may not see it (DR-3). */
  private async material(
    tx: TenantTransaction,
    { principal, projectId }: DeliveryCaller,
    id: string,
  ): Promise<Delivery['lines'][number]['material']> {
    return { submittal: await this.deps.materials.named(tx, principal, projectId, id) };
  }

  /** The approved materials this person may name on a line. */
  private pickable(tx: TenantTransaction, { principal, projectId }: DeliveryCaller) {
    return this.deps.materials.pickable(tx, principal, projectId);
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
