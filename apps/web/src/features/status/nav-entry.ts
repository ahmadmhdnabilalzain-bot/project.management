import { PulseIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'status',
  moduleId: 'health',
  labelKey: 'nav.status',
  icon: PulseIcon,
  to: '/status',
  order: NAV_ORDER.system,
  scope: 'app',
  // What is installed is the administrator's business, as `/health/details` already says.
  requiredPermission: 'tenant:admin',
};
