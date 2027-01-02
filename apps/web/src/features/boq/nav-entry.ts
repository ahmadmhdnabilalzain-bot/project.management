import { BillIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { REGISTER_PATH } from './paths';
import { BOQ_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'boq',
  moduleId: 'boq',
  labelKey: 'nav.boq',
  icon: BillIcon,
  to: REGISTER_PATH,
  scope: 'project',
  descriptionKey: 'section.boq',
  requiredPermission: BOQ_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
