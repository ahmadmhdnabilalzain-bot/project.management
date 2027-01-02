/** What other records may know of a material inspection: its material, quantity and result. */
import type { LineInspectionResult } from '@pm/contracts';
import { and, desc, eq, type SQL } from 'drizzle-orm';
import {
  inspectionMaterials,
  inspectionRequests,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  MaterialInspectionFact,
  MaterialInspectionSource,
} from '../../../platform/materials/material-inspections.js';

const RESULT_OF: Readonly<Record<string, LineInspectionResult>> = {
  approved: 'approved',
  approved_with_comments: 'approved',
  rejected: 'rejected',
  cancelled: 'cancelled',
};

async function facts(tx: TenantTransaction, where: SQL[]): Promise<MaterialInspectionFact[]> {
  const rows = await tx
    .select({
      id: inspectionRequests.id,
      ref: inspectionRequests.ref,
      ownerOrgId: inspectionRequests.ownerOrgId,
      status: inspectionRequests.status,
      materialSubmittalId: inspectionMaterials.materialSubmittalId,
      quantity: inspectionMaterials.quantity,
      uom: inspectionMaterials.uom,
    })
    .from(inspectionRequests)
    .innerJoin(inspectionMaterials, eq(inspectionMaterials.requestId, inspectionRequests.id))
    .where(and(eq(inspectionRequests.kind, 'material'), ...where))
    .orderBy(desc(inspectionRequests.createdAt));
  return rows.map(({ status, quantity, ...row }) => ({
    ...row,
    quantity: Number(quantity),
    result: RESULT_OF[status] ?? 'open',
  }));
}

export const materialInspectionSource: MaterialInspectionSource = {
  async find(tx, projectId, id) {
    const found = await facts(tx, [
      eq(inspectionRequests.projectId, projectId),
      eq(inspectionRequests.id, id),
    ]);
    return found[0] ?? null;
  },
  ofCompany: (tx, projectId, organisationId) =>
    facts(tx, [
      eq(inspectionRequests.projectId, projectId),
      eq(inspectionRequests.ownerOrgId, organisationId),
    ]),
};
