import { AlertIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { BLOCKER_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'blockers',
  moduleId: 'blockers',
  labelKey: 'nav.blockers',
  icon: AlertIcon,
  to: '/projects/$projectId/blockers',
  scope: 'project',
  descriptionKey: 'section.blockers',
  requiredPermission: BLOCKER_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
