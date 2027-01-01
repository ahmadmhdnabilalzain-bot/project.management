/** Whether a caller reads one incident: the companies of `incident.visibility`, then the place. */
import type { Principal } from '@pm/policy';
import { may } from '../hse.access.js';
import type { StoredIncident } from './incident.repository.js';
import { seesEveryIncident } from './incident.visibility.js';

export function canReadIncident(
  principal: Principal,
  incident: StoredIncident,
  employsInjured: boolean,
): boolean {
  const involved = incident.ownerOrgId === principal.orgId || employsInjured;
  return (
    (involved || seesEveryIncident(principal)) &&
    may(principal, incident.projectId, 'incident:view', {
      ownerOrgId: incident.ownerOrgId,
      locationPath: incident.locationPath,
    })
  );
}
