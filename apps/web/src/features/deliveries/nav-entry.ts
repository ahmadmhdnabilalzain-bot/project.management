import { DELIVERY_PERMISSIONS } from '@pm/contracts';
import { TruckIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'deliveries',
  moduleId: 'deliveries',
  labelKey: 'nav.deliveries',
  icon: TruckIcon,
  to: '/projects/$projectId/deliveries',
  scope: 'project',
  descriptionKey: 'section.deliveries',
  requiredPermission: DELIVERY_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
