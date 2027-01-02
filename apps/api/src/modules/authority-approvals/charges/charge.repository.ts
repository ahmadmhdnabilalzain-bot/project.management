/** Storage of charges. The database narrows every read and write to the caller's own company. */
import { and, asc, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { authorityCharges } from './charges.schema.js';

export type ChargeRow = typeof authorityCharges.$inferSelect;
export type NewCharge = typeof authorityCharges.$inferInsert;

export class AuthorityChargeRepository {
  list(tx: TenantTransaction, projectId: string, inspectionId: string): Promise<ChargeRow[]> {
    const t = authorityCharges;
    return tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.inspectionId, inspectionId)))
      .orderBy(asc(t.chargeKind));
  }

  /** One charge per company, visit and kind: a second insert breaks `authority_charges_once_uq`. */
  async insert(tx: TenantTransaction, row: NewCharge): Promise<void> {
    await tx.insert(authorityCharges).values(row);
  }

  /** Corrects the version that was read; false where it has moved since. */
  async update(
    tx: TenantTransaction,
    read: Pick<ChargeRow, 'projectId' | 'id' | 'rowVersion'>,
    change: Pick<
      NewCharge,
      'amountMinor' | 'currency' | 'receiptNo' | 'paidOn' | 'reimbursable' | 'updatedBy'
    >,
  ): Promise<boolean> {
    const t = authorityCharges;
    const rows = await tx
      .update(t)
      .set({ ...change, updatedAt: new Date() })
      .where(
        and(eq(t.projectId, read.projectId), eq(t.id, read.id), eq(t.rowVersion, read.rowVersion)),
      )
      .returning({ id: t.id });
    return rows.length === 1;
  }
}
