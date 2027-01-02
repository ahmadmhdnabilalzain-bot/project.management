import { PTW_PERMISSIONS } from '@pm/contracts';
import { HardHatIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'permits',
  moduleId: 'hse',
  labelKey: 'nav.permits',
  icon: HardHatIcon,
  to: '/projects/$projectId/permits',
  scope: 'project',
  descriptionKey: 'section.permits',
  requiredPermission: PTW_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
