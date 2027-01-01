import { BellIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'delegation',
  moduleId: 'workflow',
  labelKey: 'nav.delegation',
  icon: BellIcon,
  to: '/projects/$projectId/delegation',
  scope: 'project',
  descriptionKey: 'section.delegation',
  requiredPermission: 'approval_step:delegate',
  order: NAV_ORDER.module + 20,
};
