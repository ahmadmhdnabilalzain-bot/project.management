import { InboxIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'my-work',
  moduleId: 'workflow',
  labelKey: 'nav.myWork',
  icon: InboxIcon,
  to: '/my-work',
  order: NAV_ORDER.home + 1,
  scope: 'app',
};
