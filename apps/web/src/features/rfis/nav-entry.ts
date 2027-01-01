import { RfiIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { RFI_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'rfis',
  moduleId: 'document-control',
  labelKey: 'nav.rfis',
  icon: RfiIcon,
  to: '/projects/$projectId/document-control/rfis',
  scope: 'project',
  descriptionKey: 'section.rfis',
  requiredPermission: RFI_PERMISSIONS.view,
  order: NAV_ORDER.module,
  // In the demo build the real register stands where the example page stood.
  replaces: 'showcase.communication.rfis',
};
