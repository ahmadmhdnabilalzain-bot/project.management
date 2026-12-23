import type { DimensionlessType, Principal, ResourceContext } from '@pm/policy';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';

/**
 * Site settings and weather belong to the project, not to one discipline or location, and say so
 * to the policy (`TYPES_WITHOUT_DIMENSIONS`). The caller's organisation is given as the owner so
 * that an own-organisation role can read what everyone on site shares, and so that a new weather
 * entry, which is always the caller's organisation's own, can be written by it.
 */
const wholeSiteContext = (
  principal: Principal,
  projectId: string,
  resourceType: DimensionlessType,
): ResourceContext => ({
  tenantId: principal.tenantId,
  projectId,
  ownerOrgId: principal.orgId,
  resourceType,
  dimensions: 'none',
});

/** One organisation's weather entry: `createdBy` is its author, the caller for a new one (A5). */
export const weatherEntryContext = (
  principal: Principal,
  projectId: string,
  createdBy: string = principal.userId,
): ResourceContext => ({
  ...wholeSiteContext(principal, projectId, 'weather_entry'),
  createdBy,
});

/** Meetings are reached by record grants; the permission only says what the role may do. */
export const meetingContext = (principal: Principal, projectId: string): ResourceContext =>
  wholeSiteContext(principal, projectId, 'meeting');

const resolverOf =
  (context: (principal: Principal, projectId: string) => ResourceContext): ResourceResolver =>
  (request) => {
    const principal = getRequestPrincipal(request);
    const { projectId } = request.params as { projectId?: string };
    if (principal === undefined || projectId === undefined) {
      return undefined;
    }
    return context(principal, projectId);
  };

/** The route's own question, for the whole site; each report is judged again by its place. */
export const dailyReportResource = resolverOf((principal, projectId) => ({
  ...wholeSiteContext(principal, projectId, 'daily_site_report'),
  createdBy: principal.userId,
}));

export const siteSettingsResource = resolverOf((principal, projectId) =>
  wholeSiteContext(principal, projectId, 'site_settings'),
);
export const weatherResource = resolverOf((principal, projectId) =>
  wholeSiteContext(principal, projectId, 'weather_observation'),
);
export const meetingResource = resolverOf(meetingContext);
export const weatherEntryResource = resolverOf(weatherEntryContext);
