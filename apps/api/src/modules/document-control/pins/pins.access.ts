import { decide, type Permission } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { PinViewer } from '../../../platform/pins/pin-sources.js';
import * as drawings from '../register/drawing.repository.js';
import { drawingDimensions } from '../register/drawing.resource.js';

export interface PinRights {
  readonly mayAdd: boolean;
  readonly mayChange: boolean;
}

/**
 * What the caller's roles let it do with pins of its own company on one drawing: the question the
 * route guard asks (`pinResource`), so that the screen offers nothing the guard would refuse.
 */
export async function pinRights(
  tx: TenantTransaction,
  { principal, projectId }: PinViewer,
  drawingId: string,
): Promise<PinRights> {
  const found = await drawings.findDrawing(tx, drawingId);
  if (found === undefined) return { mayAdd: false, mayChange: false };
  const resource = {
    tenantId: principal.tenantId,
    projectId,
    id: drawingId,
    ownerOrgId: principal.orgId,
    ...(await drawingDimensions(tx, projectId, found.drawing)),
  };
  const may = (permission: Permission) =>
    decide({ principal, permission, resource }).effect === 'allow';
  return { mayAdd: may('drawing_pin:create'), mayChange: may('drawing_pin:edit') };
}
