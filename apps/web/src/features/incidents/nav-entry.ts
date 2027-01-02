import { INCIDENT_PERMISSIONS } from '@pm/contracts';
import { IncidentIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

/** Offered to who reads incidents and to who only reports them. */
export const navEntry: NavEntry = {
  id: 'incidents',
  moduleId: 'hse',
  labelKey: 'nav.incidents',
  icon: IncidentIcon,
  to: '/projects/$projectId/incidents',
  scope: 'project',
  descriptionKey: 'section.incidents',
  requiredPermission: [INCIDENT_PERMISSIONS.view, INCIDENT_PERMISSIONS.create],
  order: NAV_ORDER.module,
};
