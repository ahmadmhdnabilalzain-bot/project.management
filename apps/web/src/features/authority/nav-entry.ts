import { StampIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'authorities',
  moduleId: 'authority-approvals',
  labelKey: 'nav.authorities',
  icon: StampIcon,
  to: '/projects/$projectId/authorities',
  scope: 'project',
  descriptionKey: 'section.authorities',
  requiredPermission: 'noc:view',
  order: NAV_ORDER.module,
};
