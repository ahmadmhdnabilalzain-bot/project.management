import { HomeIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'home',
  moduleId: 'workflow',
  labelKey: 'nav.home',
  icon: HomeIcon,
  to: '/',
  order: NAV_ORDER.home,
  isExact: true,
  scope: 'app',
};
