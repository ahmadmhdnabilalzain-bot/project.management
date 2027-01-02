import { DeviationIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { DEVIATION_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'deviations',
  moduleId: 'variations',
  labelKey: 'nav.deviations',
  icon: DeviationIcon,
  to: '/projects/$projectId/deviations',
  scope: 'project',
  descriptionKey: 'section.deviations',
  requiredPermission: DEVIATION_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
