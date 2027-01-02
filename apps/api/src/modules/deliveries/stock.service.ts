/** Reading stock, and the two movements a person makes: an issue and a correction (§3.4, §3.5). */
import type {
  AdjustStockRequest,
  IssueStockRequest,
  StockBalance,
  StockMovement,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { ApprovedMaterialSource } from '../../platform/materials/approved-materials.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { companyNames, projectNodes } from '../../platform/project-tree/names.js';
import { type DeliveryCaller, deliveryScope, may } from './delivery.access.js';
import {
  deliveryForbidden,
  deliveryNotFound,
  deliveryReferenceInvalid,
} from './delivery.errors.js';
import type { Movement, StockKeeper } from './stock-keeper.js';
import type { BalanceRow, MovementRow, StockRepository } from './stock.repository.js';

const STOCK_RECORD_TYPE = 'site_stock';

export interface StockDependencies {
  readonly repository: StockRepository;
  readonly keeper: StockKeeper;
  readonly materials: ApprovedMaterialSource;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

interface Page<T> {
  readonly items: T[];
  readonly next: InstantPosition | null;
}

function pageOf<Row extends { readonly row: { readonly id: string }; readonly at: string }>(
  rows: readonly Row[],
  limit: number,
) {
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  return { shown, next: rows.length > limit && last ? { at: last.at, id: last.row.id } : null };
}

/** A movement belongs to the company that keeps the record, whatever a role says elsewhere. */
const mayMove = (caller: DeliveryCaller, permission: Permission, balance: BalanceRow): boolean =>
  balance.ownerOrgId === caller.principal.orgId && may(caller, permission, balance.ownerOrgId);

const movementView = (row: MovementRow): StockMovement => ({
  id: row.id,
  type: row.type,
  quantity: row.delta,
  occurredOn: row.occurredOn,
  wbsNodeId: row.issuedToWbsNodeId,
  adjustmentKind: row.adjustmentKind,
  reason: row.reason,
});

export class StockService {
  constructor(private readonly deps: StockDependencies) {}

  assertMay(caller: DeliveryCaller, permission: 'site_stock:issue' | 'site_stock:adjust'): void {
    if (!may(caller, permission)) throw deliveryForbidden();
  }

  async list(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    after: InstantPosition | undefined,
    limit: number,
  ): Promise<Page<StockBalance>> {
    const scope = deliveryScope(caller.principal);
    const rows = await this.deps.repository.list(tx, caller.projectId, scope, after, limit + 1);
    const { shown, next } = pageOf(rows, limit);
    const items = await this.views(
      tx,
      caller,
      shown.map(({ row }) => row),
    );
    return { items, next };
  }

  async get(tx: TenantTransaction, caller: DeliveryCaller, id: string): Promise<StockBalance> {
    const [view] = await this.views(tx, caller, [await this.found(tx, caller, id)]);
    if (view === undefined) throw deliveryNotFound();
    return view;
  }

  async ledger(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    id: string,
    after: InstantPosition | undefined,
    limit: number,
  ): Promise<Page<StockMovement>> {
    const balance = await this.found(tx, caller, id);
    const rows = await this.deps.repository.ledger(tx, balance.id, after, limit + 1);
    const { shown, next } = pageOf(rows, limit);
    return { items: shown.map(({ row }) => movementView(row)), next };
  }

  async issue(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    id: string,
    input: IssueStockRequest,
  ): Promise<void> {
    const balance = await this.movable(tx, caller, id, 'site_stock:issue');
    this.deps.moneyGuard.checkAll({ note: input.note });
    const { workPackages } = await projectNodes(tx, caller.projectId);
    if (!workPackages.some((one) => one.isNamable && one.node.id === input.wbsNodeId)) {
      throw deliveryReferenceInvalid('wbsNodeId');
    }
    await this.move(tx, caller, balance, 'site_stock.issued', {
      type: 'issue',
      delta: -input.quantity,
      issuedToWbsNodeId: input.wbsNodeId,
      reason: input.note ?? null,
    });
  }

  async adjust(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    id: string,
    input: AdjustStockRequest,
  ): Promise<void> {
    const balance = await this.movable(tx, caller, id, 'site_stock:adjust');
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    await this.move(tx, caller, balance, 'site_stock.adjusted', {
      type: 'adjustment',
      delta: input.delta,
      adjustmentKind: input.kind,
      reason: input.reason,
    });
  }

  private async move(
    tx: TenantTransaction,
    { principal }: DeliveryCaller,
    balance: BalanceRow,
    action: string,
    movement: Omit<Movement, 'actor'>,
  ): Promise<void> {
    const actor = { userId: principal.userId, organisationId: principal.orgId };
    await this.deps.keeper.move(tx, balance, { ...movement, actor });
    // The ledger row holds the quantity and the reason; the audit line holds ids only.
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: STOCK_RECORD_TYPE,
      recordId: balance.id,
      after: {},
    });
  }

  private async found(
    tx: TenantTransaction,
    { principal, projectId }: DeliveryCaller,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<BalanceRow> {
    const scope = deliveryScope(principal);
    const row = await this.deps.repository.find(tx, projectId, id, scope, options);
    if (row === null) throw deliveryNotFound();
    return row;
  }

  private async movable(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    id: string,
    permission: Permission,
  ): Promise<BalanceRow> {
    const balance = await this.found(tx, caller, id, { lock: true });
    if (!mayMove(caller, permission, balance)) throw deliveryForbidden();
    return balance;
  }

  private async views(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    rows: readonly BalanceRow[],
  ): Promise<StockBalance[]> {
    const { principal, projectId } = caller;
    const nameOf = await companyNames(
      tx,
      rows.map((row) => row.holderOrgId),
    );
    const heldOf = await this.deps.repository.held(tx, projectId, rows);
    const materials = new Map<string, StockBalance['material']>();
    for (const id of new Set(rows.map((row) => row.materialSubmittalId))) {
      const named = await this.deps.materials.named(tx, principal, projectId, id);
      materials.set(
        id,
        named === null ? null : { ref: named.ref, titleEn: named.titleEn, titleAr: named.titleAr },
      );
    }
    return rows.map((row) => ({
      id: row.id,
      holderOrgId: row.holderOrgId,
      holderName: nameOf(row.holderOrgId).nameEn,
      material: materials.get(row.materialSubmittalId) ?? null,
      uom: row.uom,
      onHand: row.onHand,
      ...heldOf(row),
      canIssue: mayMove(caller, 'site_stock:issue', row),
      canAdjust: mayMove(caller, 'site_stock:adjust', row),
    }));
  }
}
