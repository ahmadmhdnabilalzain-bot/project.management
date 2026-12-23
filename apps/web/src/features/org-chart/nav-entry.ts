import { PersonIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'org-chart',
  moduleId: 'org-chart',
  labelKey: 'nav.orgChart',
  icon: PersonIcon,
  to: '/projects/$projectId/organisation',
  scope: 'project',
  descriptionKey: 'section.orgChart',
  requiredPermission: 'org_chart:view',
  order: NAV_ORDER.module + 10,
};
