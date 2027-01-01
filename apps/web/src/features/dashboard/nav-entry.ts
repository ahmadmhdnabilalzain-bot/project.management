import { DashboardIcon, InboxIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: readonly NavEntry[] = [
  {
    id: 'my-work',
    moduleId: 'workflow',
    labelKey: 'nav.myWork',
    icon: InboxIcon,
    to: '/my-work',
    order: NAV_ORDER.home + 1,
    scope: 'app',
  },
  {
    id: 'project-dashboard',
    moduleId: 'dashboards',
    labelKey: 'nav.dashboard',
    icon: DashboardIcon,
    to: '/projects/$projectId/dashboard',
    scope: 'project',
    descriptionKey: 'section.dashboard',
    requiredPermission: 'dashboard:view',
    // The first of a project's sections.
    order: NAV_ORDER.module - 10,
  },
];
