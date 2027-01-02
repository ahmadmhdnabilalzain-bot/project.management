import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { Buyer } from './purchasing.actor.js';
import type { ChangeSupplier, CreateSupplier, Supplier } from './purchasing.contract.js';
import { PurchasingError } from './purchasing.errors.js';
import { toSupplier } from './purchasing.mapper.js';
import { pageOf } from './purchasing.paging.js';
import type { SupplierRepository, SupplierRow } from './supplier.repository.js';

export class SupplierService {
  constructor(
    private readonly repository: SupplierRepository,
    private readonly audit: AuditWriter,
    private readonly clock: Clock,
  ) {}

  async list(tx: TenantTransaction, limit: number, after: InstantPosition | undefined) {
    const { rows, next } = pageOf(await this.repository.list(tx, limit + 1, after), limit);
    return { data: rows.map(toSupplier), next };
  }

  async create(tx: TenantTransaction, buyer: Buyer, input: CreateSupplier): Promise<Supplier> {
    const { principal, projectId } = buyer;
    const row = await this.repository.insert(tx, {
      ...input,
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId: principal.orgId,
      createdBy: principal.userId,
      updatedBy: principal.userId,
    });
    await this.record(tx, buyer, row, 'recorded');
    return toSupplier(row);
  }

  async change(
    tx: TenantTransaction,
    buyer: Buyer,
    id: string,
    expected: number,
    input: ChangeSupplier,
  ): Promise<Supplier> {
    if ((await this.repository.find(tx, id)) === undefined) throw new PurchasingError('notFound');
    const row = await this.repository.update(tx, id, expected, {
      // Only what was sent: an absent field is left as it is.
      ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
      updatedBy: buyer.principal.userId,
      updatedAt: this.clock.now(),
    });
    if (row === undefined) throw new PurchasingError('staleVersion');
    await this.record(tx, buyer, row, 'changed');
    return toSupplier(row);
  }

  private async record(
    tx: TenantTransaction,
    buyer: Buyer,
    row: SupplierRow,
    done: string,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: buyer.principal.userId,
      action: `purchase_supplier.${done}`,
      recordType: 'purchase_supplier',
      recordId: row.id,
      after: { status: row.status, ownerOrgId: row.ownerOrgId },
    });
  }
}
