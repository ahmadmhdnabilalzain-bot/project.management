import { AlertIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'blockers',
  moduleId: 'blockers',
  // Carried here, so the menu's words stay out of the first download's locale files.
  label: { en: 'Raise a blocker', ar: 'تسجيل عائق' },
  icon: AlertIcon,
  to: '/projects/$projectId/blockers',
  scope: 'project',
  requiredPermission: 'blocker:create',
  order: NAV_ORDER.module + 1,
};
