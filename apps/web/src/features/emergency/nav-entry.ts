import { PhoneIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'emergency',
  moduleId: 'emergency',
  labelKey: 'nav.emergency',
  icon: PhoneIcon,
  to: '/projects/$projectId/emergency',
  scope: 'project',
  descriptionKey: 'section.emergency',
  requiredPermission: 'emergency_plan:view',
  order: NAV_ORDER.module + 11,
};
