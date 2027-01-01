import { AlertIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { REGISTER_PATH } from './paths';
import { RISK_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'risks',
  moduleId: 'risk',
  labelKey: 'nav.risks',
  icon: AlertIcon,
  to: REGISTER_PATH,
  scope: 'project',
  descriptionKey: 'section.risks',
  requiredPermission: RISK_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
