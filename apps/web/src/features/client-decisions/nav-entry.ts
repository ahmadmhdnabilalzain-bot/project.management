import { DecisionIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { DECISION_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'client-decisions',
  moduleId: 'client-decisions',
  labelKey: 'nav.clientDecisions',
  icon: DecisionIcon,
  to: '/projects/$projectId/client-decisions',
  scope: 'project',
  descriptionKey: 'section.clientDecisions',
  requiredPermission: DECISION_PERMISSIONS.view,
  order: NAV_ORDER.module,
  // In the demo build the real register stands where the example page stood.
  replaces: 'showcase.communication.decisions',
};
