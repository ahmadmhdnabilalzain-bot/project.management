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
  // Either one: whoever may raise reaches the form, and only a reader the register.
  requiredPermission: [BLOCKER_PERMISSIONS.view, BLOCKER_PERMISSIONS.create],
  order: NAV_ORDER.module,
};
