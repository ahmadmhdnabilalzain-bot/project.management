import { ExtensionIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { EOT_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'eot-claims',
  moduleId: 'variations',
  labelKey: 'nav.eotClaims',
  icon: ExtensionIcon,
  to: '/projects/$projectId/eot-claims',
  scope: 'project',
  descriptionKey: 'section.eotClaims',
  requiredPermission: EOT_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
