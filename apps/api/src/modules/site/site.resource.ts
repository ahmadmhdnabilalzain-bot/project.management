import type { DimensionlessType } from '@pm/policy';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * Site settings and weather belong to the project, not to one organisation, discipline or
 * location, and say so to the policy (`TYPES_WITHOUT_DIMENSIONS`). The caller's organisation is
 * given as the owner so that an own-organisation role can read what everyone on site shares.
 */
const wholeSiteResource =
  (resourceType: DimensionlessType): ResourceResolver =>
  (request) => {
    const principal = getRequestPrincipal(request);
    const { projectId } = request.params as { projectId?: string };
    if (principal === undefined || projectId === undefined) {
      return undefined;
    }
    return {
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId: principal.orgId,
      resourceType,
      dimensions: 'none',
    };
  };

export const siteSettingsResource = wholeSiteResource('site_settings');
export const weatherResource = wholeSiteResource('weather_observation');
