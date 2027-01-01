import { ResponsibilityIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'responsibility',
  moduleId: 'responsibility',
  labelKey: 'nav.responsibility',
  icon: ResponsibilityIcon,
  to: '/projects/$projectId/responsibility',
  scope: 'project',
  descriptionKey: 'section.responsibility',
  requiredPermission: 'responsibility:view',
  order: NAV_ORDER.module + 11,
};
