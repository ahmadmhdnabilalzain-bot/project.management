import { BoxesIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'site-stock',
  moduleId: 'deliveries',
  labelKey: 'nav.siteStock',
  icon: BoxesIcon,
  to: '/projects/$projectId/site-stock',
  scope: 'project',
  descriptionKey: 'section.siteStock',
  requiredPermission: 'site_stock:view',
  order: NAV_ORDER.module,
};
