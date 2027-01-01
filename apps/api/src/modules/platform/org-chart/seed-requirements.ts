import { eq } from 'drizzle-orm';
import { positionRequirement } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { staffRoles } from '../../staff-documents/staff-documents.schema.js';
import seed from './seed/position-requirements.v1.json' with { type: 'json' };

/**
 * The seats each type of company is expected to fill (design section 7.4). Every row is market
 * practice: a legal duty is added only with its source and its condition. Run after the staff
 * catalogue, on a provisioning connection; a row that exists is left as it is.
 */
export async function seedPositionRequirements(
  tx: TenantTransaction,
  tenantId: string,
): Promise<number> {
  const roles = await tx
    .select({ id: staffRoles.id, code: staffRoles.code })
    .from(staffRoles)
    .where(eq(staffRoles.tenantId, tenantId));
  const idOf = new Map(roles.map((one) => [one.code, one.id]));
  const rows = seed.rows.flatMap(({ role, ...row }) => {
    const staffRoleId = idOf.get(role);
    return staffRoleId === undefined ? [] : [{ ...row, tenantId, staffRoleId }];
  });
  if (rows.length === 0) return 0;
  const added = await tx
    .insert(positionRequirement)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: positionRequirement.id });
  return added.length;
}
