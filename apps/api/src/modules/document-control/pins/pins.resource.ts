import type { ResourceResolver } from '../../../platform/authz/require-permission.decorator.js';
import { drawingResource } from '../register/drawing.resource.js';
import { getRequestPrincipal } from '../../../platform/authz/request-principal.js';

/**
 * A pin is changed with the drawing's discipline and location, and as the caller's own company.
 * Whose pin it is stays with the service: the guard answering `403` for another company's pin
 * would tell that a hidden one exists.
 */
export const pinResource: ResourceResolver = async (request) => {
  const principal = getRequestPrincipal(request);
  const drawing = await drawingResource(request);
  return principal === undefined || drawing === undefined
    ? undefined
    : { ...drawing, ownerOrgId: principal.orgId };
};
