import { TransmittalIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { REGISTER_PATH } from './paths';
import { TRANSMITTAL_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'transmittals',
  moduleId: 'document-control',
  labelKey: 'nav.transmittals',
  icon: TransmittalIcon,
  to: REGISTER_PATH,
  scope: 'project',
  descriptionKey: 'section.transmittals',
  requiredPermission: TRANSMITTAL_PERMISSIONS.view,
  order: NAV_ORDER.module,
  // In the demo build the real register stands where the example page stood.
  replaces: 'showcase.communication.transmittals',
};
