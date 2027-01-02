import { ProgressIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'progress',
  moduleId: 'progress',
  labelKey: 'nav.progress',
  icon: ProgressIcon,
  to: '/projects/$projectId/progress',
  scope: 'project',
  descriptionKey: 'section.progress',
  requiredPermission: 'progress:view',
  order: NAV_ORDER.module + 12,
};
