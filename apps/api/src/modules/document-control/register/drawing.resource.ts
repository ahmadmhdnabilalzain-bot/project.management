import type { Principal, ResourceContext } from '@pm/policy';
import type { ResourceResolver } from '../../../platform/authz/require-permission.decorator.js';
import {
  getRequestPrincipal,
  type RequestPrincipal,
} from '../../../platform/authz/request-principal.js';
import { findLocationPaths } from '../../../platform/database/location-paths.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { idParamSchema } from './drawing.contract.js';
import * as repository from './drawing.repository.js';

/**
 * What the policy service decides a drawing route on (design 02 §2.3). Reading the register has no
 * discipline or location; every change is decided on the drawing's own.
 */

/** The dimensions of a drawing, or of the one a create describes. */
export async function drawingDimensions(
  tx: TenantTransaction,
  projectId: string,
  drawing: { disciplineCode?: string | undefined; locationNodeId?: string | null | undefined },
): Promise<Pick<ResourceContext, 'discipline' | 'locationPath'>> {
  const { disciplineCode, locationNodeId } = drawing;
  const path = locationNodeId
    ? (await findLocationPaths(tx, projectId, [locationNodeId])).get(locationNodeId)
    : undefined;
  return {
    ...(disciplineCode === undefined ? {} : { discipline: disciplineCode }),
    ...(path === undefined ? {} : { locationPath: path }),
  };
}

/**
 * One revision as its originating company's record, read in the caller's own scope: the row shows
 * only to a company that holds a grant on it. Saving its file also assigns it to that company (A2);
 * attaching and the general attachment routes stay with the originator.
 */
export async function revisionContext(
  tx: TenantTransaction,
  scope: { projectId: string },
  revisionId: string,
): Promise<ResourceContext | undefined> {
  const [found] = await repository.selectRevisionWithDrawing(tx, revisionId);
  if (found === undefined) return undefined;
  const { revision, drawing } = found;
  return {
    tenantId: revision.tenantId,
    projectId: revision.projectId,
    id: revision.id,
    ownerOrgId: revision.ownerOrgId,
    ...(await drawingDimensions(tx, scope.projectId, drawing)),
  };
}

function target(request: Parameters<ResourceResolver>[0]) {
  const principal = getRequestPrincipal(request);
  const { projectId, drawingId, revisionId } = request.params as {
    projectId?: string;
    drawingId?: string;
    revisionId?: string;
  };
  return principal === undefined || projectId === undefined
    ? null
    : { principal, projectId, drawingId, revisionId };
}

/** The register as a whole: decision of the leader, on the list `TYPES_WITHOUT_DIMENSIONS`. */
export const registerContext = (principal: Principal, projectId: string): ResourceContext => ({
  tenantId: principal.tenantId,
  projectId,
  ownerOrgId: principal.orgId,
  dimensions: 'none',
  resourceType: 'drawing_register',
});

export const registerResource: ResourceResolver = (request) => {
  const at = target(request);
  return at === null ? undefined : registerContext(at.principal, at.projectId);
};

/** The choices of the form that adds or sends a drawing: they belong to no trade and no area. */
export const drawingOptionsResource: ResourceResolver = (request) => {
  const at = target(request);
  if (at === null) return undefined;
  return {
    tenantId: at.principal.tenantId,
    projectId: at.projectId,
    ownerOrgId: at.principal.orgId,
    dimensions: 'none',
    resourceType: 'drawing_options',
  };
};

/** A resolver has no injector: the module hands it the database at start. */
let database: Pick<Database, 'withScope'> | undefined;

export function setDrawingResourceDatabase(value: typeof database): void {
  database = value;
}

function inScope<T>(
  principal: RequestPrincipal,
  projectId: string,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  if (database === undefined) throw new Error('The drawing resolvers have no database yet.');
  const { tenantId, orgId } = principal;
  return database.withScope({ tenantId, projectId, partyOrgId: orgId }, work);
}

/** A new drawing: the discipline and location it asks for. The body is validated after this. */
export const newDrawingResource: ResourceResolver = async (request) => {
  const at = target(request);
  if (at === null) return undefined;
  const body = (request.body ?? {}) as { disciplineCode?: unknown; locationNodeId?: unknown };
  const location = idParamSchema.safeParse(body.locationNodeId);
  const dimensions = await inScope(at.principal, at.projectId, (tx) =>
    drawingDimensions(tx, at.projectId, {
      disciplineCode: typeof body.disciplineCode === 'string' ? body.disciplineCode : undefined,
      locationNodeId: location.success ? location.data : undefined,
    }),
  );
  return {
    tenantId: at.principal.tenantId,
    projectId: at.projectId,
    ownerOrgId: at.principal.orgId,
    ...dimensions,
  };
};

/** An existing drawing, with its own company, discipline and location. */
export const drawingResource: ResourceResolver = async (request) => {
  const at = target(request);
  const id = idParamSchema.safeParse(at?.drawingId);
  if (at === null || !id.success) return undefined;
  return inScope(at.principal, at.projectId, async (tx) => {
    const found = await repository.findDrawing(tx, id.data);
    if (found === undefined) return undefined;
    const { drawing } = found;
    return {
      tenantId: drawing.tenantId,
      projectId: drawing.projectId,
      id: drawing.id,
      ownerOrgId: drawing.ownerOrgId,
      ...(await drawingDimensions(tx, at.projectId, drawing)),
    };
  });
};

/**
 * A drawing somebody else may own, as the place where the caller's company writes its own notes:
 * the drawing's discipline and location, the caller's company. Which revision the company holds is
 * row security.
 */
export async function noteContext(
  tx: TenantTransaction,
  principal: { tenantId: string; orgId: string },
  projectId: string,
  drawing: {
    id: string;
    disciplineCode: string;
    locationNodeId: string | null;
  },
): Promise<ResourceContext> {
  return {
    tenantId: principal.tenantId,
    projectId,
    id: drawing.id,
    ownerOrgId: principal.orgId,
    ...(await drawingDimensions(tx, projectId, drawing)),
  };
}

export const noteResource: ResourceResolver = async (request) => {
  const at = target(request);
  const drawingId = idParamSchema.safeParse(at?.drawingId);
  const revisionId = idParamSchema.safeParse(at?.revisionId);
  if (at === null || !drawingId.success || !revisionId.success) return undefined;
  return inScope(at.principal, at.projectId, async (tx) => {
    // A company that does not hold the revision gets a 404, whatever its person may do.
    const [found] = await repository.selectRevisionWithDrawing(tx, revisionId.data);
    if (found?.drawing.id !== drawingId.data) return undefined;
    return noteContext(tx, at.principal, at.projectId, found.drawing);
  });
};
