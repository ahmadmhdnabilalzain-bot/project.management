import { VariationIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { VARIATION_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'variations',
  moduleId: 'variations',
  labelKey: 'nav.variations',
  icon: VariationIcon,
  to: '/projects/$projectId/variations',
  scope: 'project',
  descriptionKey: 'section.variations',
  requiredPermission: VARIATION_PERMISSIONS.view,
  order: NAV_ORDER.module,
  // In the demo build the real register stands where the example page stood.
  replaces: 'showcase.money.variations',
};
