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

  /** One charge per company, visit and kind: typing it again corrects it. */
  async put(tx: TenantTransaction, row: NewCharge): Promise<void> {
    const t = authorityCharges;
    const { amountMinor, currency, receiptNo, paidOn, reimbursable, updatedBy } = row;
    await tx
      .insert(t)
      .values(row)
      .onConflictDoUpdate({
        target: [t.tenantId, t.ownerOrgId, t.inspectionId, t.chargeKind],
        set: {
          amountMinor,
          currency,
          receiptNo,
          paidOn,
          reimbursable,
          updatedBy,
          updatedAt: new Date(),
        },
      });
  }
}
