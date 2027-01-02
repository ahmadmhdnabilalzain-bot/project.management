/** What other records may know of a material inspection: its material, quantity and result. */
import type { LineInspectionResult } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { and, desc, eq, type SQL } from 'drizzle-orm';
import {
  inspectionMaterials,
  inspectionRequests,
  locationNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  MaterialInspectionFact,
  MaterialInspectionSource,
} from '../../../platform/materials/material-inspections.js';
import { visibilityOf } from './inspection.access.js';

const RESULT_OF: Readonly<Record<string, LineInspectionResult>> = {
  approved: 'approved',
  approved_with_comments: 'approved',
  rejected: 'rejected',
  cancelled: 'cancelled',
};

async function rowsOf(tx: TenantTransaction, where: SQL[]) {
  return tx
    .select({
      request: inspectionRequests,
      locationPath: locationNodes.path,
      material: inspectionMaterials,
    })
    .from(inspectionRequests)
    .innerJoin(inspectionMaterials, eq(inspectionMaterials.requestId, inspectionRequests.id))
    .leftJoin(locationNodes, eq(locationNodes.id, inspectionRequests.locationNodeId))
    .where(and(eq(inspectionRequests.kind, 'material'), ...where))
    .orderBy(desc(inspectionRequests.createdAt));
}

type Row = Awaited<ReturnType<typeof rowsOf>>[number];

const factOf = ({ request, material }: Row): MaterialInspectionFact => ({
  id: request.id,
  ref: request.ref,
  ownerOrgId: request.ownerOrgId,
  materialSubmittalId: material.materialSubmittalId,
  quantity: Number(material.quantity),
  uom: material.uom,
  result: RESULT_OF[request.status] ?? 'open',
  createdAt: request.createdAt,
});

/** The module's own rule of who sees a request; a status-only reader gets its number and result. */
const isSeen = (principal: Principal, projectId: string, { request, locationPath }: Row): boolean =>
  visibilityOf(principal, projectId, { ...request, kind: 'material', locationPath }) !== 'hidden';

const one = (projectId: string, id: string): SQL[] => [
  eq(inspectionRequests.projectId, projectId),
  eq(inspectionRequests.id, id),
];

export const materialInspectionSource: MaterialInspectionSource = {
  async find(tx, projectId, id) {
    const [row] = await rowsOf(tx, one(projectId, id));
    return row === undefined ? null : factOf(row);
  },
  async visible(tx, principal, projectId, id) {
    const [row] = await rowsOf(tx, one(projectId, id));
    return row !== undefined && isSeen(principal, projectId, row) ? factOf(row) : null;
  },
  async ownOf(tx, principal, projectId) {
    const rows = await rowsOf(tx, [
      eq(inspectionRequests.projectId, projectId),
      eq(inspectionRequests.ownerOrgId, principal.orgId),
    ]);
    return rows.filter((row) => isSeen(principal, projectId, row)).map(factOf);
  },
};
