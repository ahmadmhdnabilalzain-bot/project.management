import { HomeIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

/** Inside a project, Home is that project's page. */
export const navEntry: NavEntry = {
  id: 'home',
  moduleId: 'workflow',
  labelKey: 'nav.home',
  icon: HomeIcon,
  to: '/',
  projectTo: '/projects/$projectId',
  order: NAV_ORDER.home,
  isExact: true,
  scope: 'app',
};
