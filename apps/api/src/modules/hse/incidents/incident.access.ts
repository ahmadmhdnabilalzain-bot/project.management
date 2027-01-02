/** Whether a caller reads one incident: the companies of `incident.visibility`, then the place. */
import type { Permission, Principal } from '@pm/policy';
import { may } from '../hse.access.js';
import { hseForbidden } from '../hse.errors.js';
import type { FoundIncident, StoredIncident } from './incident.repository.js';
import { seesEveryIncident } from './incident.visibility.js';

export function canReadIncident(
  principal: Principal,
  incident: StoredIncident,
  involves: boolean,
): boolean {
  const involved = incident.ownerOrgId === principal.orgId || involves;
  return (
    (involved || seesEveryIncident(principal)) &&
    may(principal, incident.projectId, 'incident:view', {
      ownerOrgId: incident.ownerOrgId,
      locationPath: incident.locationPath,
    })
  );
}

/**
 * Whether a caller acts on an incident with a right. Reading it is not enough: the work on it is
 * done by the company that reported it, or by the site’s one main contractor.
 */
export function handles(
  principal: Principal,
  incident: FoundIncident,
  permission: Permission,
): boolean {
  const own = incident.ownerOrgId === principal.orgId;
  return (
    (own || incident.siteContractorOrgId === principal.orgId) &&
    may(principal, incident.projectId, permission, {
      ownerOrgId: incident.ownerOrgId,
      locationPath: incident.locationPath,
    })
  );
}

export function assertHandles(
  principal: Principal,
  incident: FoundIncident,
  permission: Permission,
): void {
  if (!handles(principal, incident, permission)) throw hseForbidden();
}
