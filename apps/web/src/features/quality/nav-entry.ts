import { QUALITY_PERMISSIONS } from '@pm/contracts';
import { PulseIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'quality',
  moduleId: 'quality',
  labelKey: 'nav.quality',
  icon: PulseIcon,
  to: '/projects/$projectId/quality',
  scope: 'project',
  requiredPermission: QUALITY_PERMISSIONS.viewInspections,
  order: NAV_ORDER.module,
};
